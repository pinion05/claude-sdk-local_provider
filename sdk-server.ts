import express from 'express';
import cors from 'cors';
import { spawn } from 'child_process';

const app = express();
const PORT = process.env.PORT || 1234;

// Model mapping
const MODEL_MAP: Record<string, string> = {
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

app.use(cors());
app.use(express.json());

// Execute Claude Code using spawn for better streaming
async function executeClaudeCode(prompt: string, model?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const selectedModel = MODEL_MAP[model || ''] || model || DEFAULT_MODEL;
    
    console.log(`Executing with model: ${selectedModel}`);
    const startTime = Date.now();
    
    // Use global claude command
    const claude = spawn('claude', [
      '--print',
      '--model', selectedModel,
      '--dangerously-skip-permissions',
      '--output-format', 'json'
    ]);
    
    let output = '';
    let errorOutput = '';
    
    // Handle stdout
    claude.stdout.on('data', (data) => {
      const chunk = data.toString();
      try {
        const json = JSON.parse(chunk.trim());
        if (json.content) {
          output = json.content;
        }
      } catch (e) {
        output += chunk;
      }
    });
    
    // Handle stderr
    claude.stderr.on('data', (data) => {
      errorOutput += data.toString();
    });
    
    // Handle process exit
    claude.on('close', (code) => {
      const elapsed = Date.now() - startTime;
      console.log(`Response time: ${elapsed}ms, Exit code: ${code}`);
      
      if (code === 0) {
        resolve(output || errorOutput);
      } else {
        reject(new Error(errorOutput || `Process exited with code ${code}`));
      }
    });
    
    // Handle errors
    claude.on('error', (err) => {
      reject(err);
    });
    
    // Send prompt to stdin
    claude.stdin.write(prompt);
    claude.stdin.end();
    
    // Set timeout
    setTimeout(() => {
      claude.kill('SIGTERM');
      reject(new Error('Request timeout after 60 seconds'));
    }, 60000);
  });
}

// GET endpoint
app.get('/v1/chat/completions', async (req, res) => {
  const { prompt, messages, model } = req.query;
  
  let userPrompt = prompt as string;
  
  if (!userPrompt && messages) {
    try {
      const parsedMessages = JSON.parse(messages as string);
      const lastUserMessage = parsedMessages
        .filter((msg: any) => msg.role === 'user')
        .pop();
      userPrompt = lastUserMessage?.content || '';
    } catch (e) {
      userPrompt = messages as string;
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
    const content = await executeClaudeCode(userPrompt, model as string);
    const responseTime = Date.now() - startTime;
    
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
  } catch (error: any) {
    console.error('Error executing Claude Code:', error);
    res.status(500).json({
      error: {
        message: error.message || 'Failed to execute Claude Code',
        type: 'internal_error',
        code: 'claude_execution_error'
      }
    });
  }
});

// POST endpoint
app.post('/v1/chat/completions', async (req, res) => {
  const { messages, prompt, model } = req.body;
  
  let userPrompt = prompt;
  
  if (!userPrompt && messages && Array.isArray(messages)) {
    const lastUserMessage = messages
      .filter((msg: any) => msg.role === 'user')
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
    const content = await executeClaudeCode(userPrompt, model);
    const responseTime = Date.now() - startTime;
    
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
  } catch (error: any) {
    console.error('Error executing Claude Code:', error);
    res.status(500).json({
      error: {
        message: error.message || 'Failed to execute Claude Code',
        type: 'internal_error',
        code: 'claude_execution_error'
      }
    });
  }
});

// Models endpoint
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

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

// Main page
app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>Claude SDK Local Provider (TypeScript)</title>
      <style>
        body { font-family: system-ui; padding: 40px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; }
        .container { max-width: 800px; margin: 0 auto; }
        .card { background: white; color: #333; padding: 20px; border-radius: 10px; margin: 20px 0; }
        code { background: #f4f4f4; padding: 2px 6px; border-radius: 3px; }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>🚀 Claude SDK Local Provider (TypeScript)</h1>
        <div class="card">
          <h2>✨ Features</h2>
          <ul>
            <li>Uses global Claude Code installation</li>
            <li>TypeScript for better type safety</li>
            <li>Stream processing for better performance</li>
            <li>Response time tracking</li>
          </ul>
        </div>
        <div class="card">
          <h2>📦 Available Models</h2>
          <ul>
            <li><code>claude-opus-4-1</code> - Most capable</li>
            <li><code>claude-sonnet-4</code> - Balanced (default)</li>
            <li><code>claude-haiku-3-5</code> - Fast</li>
          </ul>
        </div>
        <div class="card">
          <h2>🔗 Endpoints</h2>
          <ul>
            <li>GET/POST <code>/v1/chat/completions</code></li>
            <li>GET <code>/v1/models</code></li>
            <li>GET <code>/health</code></li>
          </ul>
        </div>
      </div>
    </body>
    </html>
  `);
});

app.listen(PORT, () => {
  console.log(`\n🚀 Claude SDK Local Provider (TypeScript) running on http://localhost:${PORT}`);
  console.log(`\n📦 Using global Claude Code installation`);
  console.log(`\n✨ Available Models:`);
  console.log(`  - claude-opus-4-1 (alias: opus)`);
  console.log(`  - claude-sonnet-4 (alias: sonnet) [Default]`);
  console.log(`  - claude-haiku-3-5 (alias: haiku)`);
});