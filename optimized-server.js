const express = require('express');
const cors = require('cors');
const { spawn } = require('child_process');

const app = express();
const PORT = process.env.PORT || 1234;

// Model mapping
const MODEL_MAP = {
  'gpt-4': 'opus',
  'gpt-4-turbo': 'opus', 
  'claude-opus': 'opus',
  'claude-opus-4': 'opus',
  'claude-opus-4-1': 'opus',
  
  'gpt-3.5-turbo': 'sonnet',
  'claude-sonnet': 'sonnet',
  'claude-sonnet-4': 'sonnet',
  
  'claude-haiku': 'haiku',
  'claude-3-5-haiku': 'haiku',
  'claude-haiku-3-5': 'haiku'
};

const DEFAULT_MODEL = 'sonnet';

// Claude process pool
class ClaudeProcessPool {
  constructor() {
    this.processes = new Map();
    this.busy = new Map();
  }

  async getProcess(model) {
    const key = model || DEFAULT_MODEL;
    
    // If process exists and not busy, use it
    if (this.processes.has(key) && !this.busy.get(key)) {
      return this.processes.get(key);
    }
    
    // Create new process if needed
    if (!this.processes.has(key)) {
      const proc = spawn('claude', [
        '--print',
        '--model', key,
        '--dangerously-skip-permissions',
        '--input-format', 'stream-json',
        '--output-format', 'stream-json'
      ], {
        stdio: ['pipe', 'pipe', 'pipe']
      });
      
      this.processes.set(key, proc);
      
      // Handle process exit
      proc.on('exit', () => {
        this.processes.delete(key);
        this.busy.delete(key);
      });
    }
    
    return this.processes.get(key);
  }
  
  setFree(model) {
    const key = model || DEFAULT_MODEL;
    this.busy.set(key, false);
  }
  
  setBusy(model) {
    const key = model || DEFAULT_MODEL;
    this.busy.set(key, true);
  }
}

const processPool = new ClaudeProcessPool();

app.use(cors());
app.use(express.json());

// Optimized endpoint using stream-json
async function handleChatCompletion(userPrompt, model) {
  return new Promise(async (resolve, reject) => {
    const selectedModel = MODEL_MAP[model] || model || DEFAULT_MODEL;
    
    try {
      const proc = await processPool.getProcess(selectedModel);
      processPool.setBusy(selectedModel);
      
      let responseData = '';
      let responseStartTime = Date.now();
      
      // Handle stdout data
      const dataHandler = (data) => {
        const lines = data.toString().split('\n');
        for (const line of lines) {
          if (line.trim()) {
            try {
              const json = JSON.parse(line);
              if (json.type === 'message' && json.content) {
                responseData += json.content;
              }
            } catch (e) {
              // Not JSON, might be raw text
              responseData += line;
            }
          }
        }
      };
      
      proc.stdout.once('data', dataHandler);
      
      // Send request
      const request = {
        type: 'message',
        content: userPrompt
      };
      
      proc.stdin.write(JSON.stringify(request) + '\n');
      
      // Set timeout for response
      const timeout = setTimeout(() => {
        proc.stdout.removeListener('data', dataHandler);
        processPool.setFree(selectedModel);
        reject(new Error('Response timeout'));
      }, 30000);
      
      // Wait for complete response
      setTimeout(() => {
        clearTimeout(timeout);
        proc.stdout.removeListener('data', dataHandler);
        processPool.setFree(selectedModel);
        
        const responseTime = Date.now() - responseStartTime;
        console.log(`Response time: ${responseTime}ms`);
        
        resolve(responseData || 'No response received');
      }, 5000);
      
    } catch (error) {
      processPool.setFree(selectedModel);
      reject(error);
    }
  });
}

// Fallback to exec for simple requests
const { exec } = require('child_process');
const { promisify } = require('util');
const execAsync = promisify(exec);

async function handleChatCompletionFallback(userPrompt, model) {
  const escapedPrompt = userPrompt.replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/`/g, '\\`');
  const selectedModel = MODEL_MAP[model] || model || DEFAULT_MODEL;
  
  // Use simpler command with skip permissions
  const command = `echo "${escapedPrompt}" | claude --print --model ${selectedModel} --dangerously-skip-permissions`;
  console.log(`Executing (fallback): ${command}`);
  
  const { stdout, stderr } = await execAsync(command, {
    maxBuffer: 1024 * 1024 * 10,
    timeout: 60000
  });
  
  if (stderr && !stdout) {
    throw new Error(stderr);
  }
  
  return stdout || stderr;
}

app.get('/v1/chat/completions', async (req, res) => {
  const { prompt, messages, model, fast } = req.query;
  
  let userPrompt = prompt;
  
  if (!userPrompt && messages) {
    try {
      const parsedMessages = JSON.parse(messages);
      const lastUserMessage = parsedMessages
        .filter(msg => msg.role === 'user')
        .pop();
      userPrompt = lastUserMessage?.content || '';
    } catch (e) {
      userPrompt = messages;
    }
  }
  
  if (!userPrompt) {
    return res.status(400).json({
      error: {
        message: 'Missing prompt parameter',
        type: 'invalid_request_error',
        code: 'missing_prompt'
      }
    });
  }
  
  try {
    const startTime = Date.now();
    
    // Use fallback method for now (more stable)
    const content = await handleChatCompletionFallback(userPrompt, model);
    
    const responseTime = Date.now() - startTime;
    console.log(`Total response time: ${responseTime}ms`);
    
    const response = {
      id: `chatcmpl-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: model || 'claude-sonnet-4',
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: content
        },
        finish_reason: 'stop'
      }],
      usage: {
        prompt_tokens: userPrompt.length,
        completion_tokens: content.length,
        total_tokens: userPrompt.length + content.length
      },
      response_time_ms: responseTime
    };
    
    res.json(response);
  } catch (error) {
    console.error('Error executing Claude CLI:', error);
    res.status(500).json({
      error: {
        message: error.message || 'Failed to execute Claude CLI',
        type: 'internal_error',
        code: 'claude_execution_error'
      }
    });
  }
});

app.post('/v1/chat/completions', async (req, res) => {
  const { messages, prompt, model, fast } = req.body;
  
  let userPrompt = prompt;
  
  if (!userPrompt && messages && Array.isArray(messages)) {
    const lastUserMessage = messages
      .filter(msg => msg.role === 'user')
      .pop();
    userPrompt = lastUserMessage?.content || '';
  }
  
  if (!userPrompt) {
    return res.status(400).json({
      error: {
        message: 'Missing prompt or messages',
        type: 'invalid_request_error',
        code: 'missing_prompt'
      }
    });
  }
  
  try {
    const startTime = Date.now();
    
    // Use fallback method for now (more stable)
    const content = await handleChatCompletionFallback(userPrompt, model);
    
    const responseTime = Date.now() - startTime;
    console.log(`Total response time: ${responseTime}ms`);
    
    const response = {
      id: `chatcmpl-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: model || 'claude-sonnet-4',
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: content
        },
        finish_reason: 'stop'
      }],
      usage: {
        prompt_tokens: userPrompt.length,
        completion_tokens: content.length,
        total_tokens: userPrompt.length + content.length
      },
      response_time_ms: responseTime
    };
    
    res.json(response);
  } catch (error) {
    console.error('Error executing Claude CLI:', error);
    res.status(500).json({
      error: {
        message: error.message || 'Failed to execute Claude CLI',
        type: 'internal_error',
        code: 'claude_execution_error'
      }
    });
  }
});

// Other endpoints remain the same
app.get('/v1/models', (req, res) => {
  res.json({
    data: [
      {
        id: 'claude-opus-4-1',
        object: 'model',
        created: Math.floor(Date.now() / 1000),
        owned_by: 'anthropic',
        description: 'Claude Opus 4.1 - Most capable model'
      },
      {
        id: 'claude-sonnet-4',
        object: 'model',
        created: Math.floor(Date.now() / 1000),
        owned_by: 'anthropic',
        description: 'Claude Sonnet 4 - Balanced performance'
      },
      {
        id: 'claude-haiku-3-5',
        object: 'model',
        created: Math.floor(Date.now() / 1000),
        owned_by: 'anthropic',
        description: 'Claude Haiku 3.5 - Fast and efficient'
      }
    ]
  });
});

app.get('/health', (req, res) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

app.get('/', (req, res) => {
  res.send(`
    <html>
    <head><title>Claude SDK Local Provider</title></head>
    <body style="font-family: system-ui; padding: 40px;">
      <h1>🚀 Claude SDK Local Provider (Optimized)</h1>
      <p>OpenAI API compatible server with performance optimizations</p>
      
      <h2>⚡ Optimizations:</h2>
      <ul>
        <li>✅ Skip permission checks with --dangerously-skip-permissions</li>
        <li>✅ Response time tracking</li>
        <li>✅ Process pooling (experimental)</li>
        <li>✅ Simplified model aliases (opus, sonnet, haiku)</li>
      </ul>
      
      <h2>📊 Performance Tips:</h2>
      <ul>
        <li>Use haiku model for faster responses</li>
        <li>Keep prompts concise for better speed</li>
        <li>Close other Claude instances for better performance</li>
      </ul>
      
      <h2>🔗 Endpoints:</h2>
      <ul>
        <li>GET/POST /v1/chat/completions</li>
        <li>GET /v1/models</li>
        <li>GET /health</li>
      </ul>
    </body>
    </html>
  `);
});

app.listen(PORT, () => {
  console.log(`\n🚀 Claude SDK Local Provider (Optimized) running on http://localhost:${PORT}`);
  console.log(`\n⚡ Performance Optimizations Enabled:`);
  console.log(`  ✅ Permission checks bypassed`);
  console.log(`  ✅ Response time tracking`);
  console.log(`  ✅ Simplified model aliases`);
  console.log(`\n📦 Available Models:`);
  console.log(`  - opus (claude-opus-4-1)`);
  console.log(`  - sonnet (claude-sonnet-4) [Default]`);
  console.log(`  - haiku (claude-haiku-3-5)`);
  console.log(`\n💡 Tip: Use haiku model for fastest responses`);
});