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
  'claude-opus-4-1-20250805': 'opus',
  'opus': 'opus',
  
  'gpt-3.5-turbo': 'sonnet',
  'claude-sonnet': 'sonnet',
  'claude-sonnet-4': 'sonnet',
  'claude-sonnet-4-20250514': 'sonnet',
  'sonnet': 'sonnet',
  
  'claude-haiku': 'haiku',
  'claude-3-5-haiku': 'haiku',
  'claude-haiku-3-5': 'haiku',
  'claude-3-5-haiku-20241022': 'haiku',
  'haiku': 'haiku'
};

const DEFAULT_MODEL = 'sonnet';

app.use(cors());
app.use(express.json());

// Execute Claude with streaming support
function executeClaudeStream(prompt, model = DEFAULT_MODEL) {
  return new Promise((resolve, reject) => {
    const selectedModel = MODEL_MAP[model] || model || DEFAULT_MODEL;
    
    console.log(`[${new Date().toISOString()}] Executing with model: ${selectedModel}`);
    const startTime = Date.now();
    
    const claude = spawn('claude', [
      '--print',
      '--model', selectedModel,
      '--dangerously-skip-permissions'
    ], {
      stdio: ['pipe', 'pipe', 'pipe']
    });
    
    let output = '';
    let errorOutput = '';
    
    claude.stdout.on('data', (data) => {
      const chunk = data.toString();
      output += chunk;
    });
    
    claude.stderr.on('data', (data) => {
      const chunk = data.toString();
      errorOutput += chunk;
      console.error(`[STDERR]: ${chunk}`);
    });
    
    claude.on('close', (code) => {
      const elapsed = Date.now() - startTime;
      console.log(`[${new Date().toISOString()}] Response time: ${elapsed}ms, Exit code: ${code}`);
      
      if (code === 0 || output.length > 0) {
        resolve(output);
      } else {
        reject(new Error(errorOutput || `Process exited with code ${code}`));
      }
    });
    
    claude.on('error', (err) => {
      console.error(`[ERROR]: ${err}`);
      reject(err);
    });
    
    // Write prompt and close stdin
    claude.stdin.write(prompt);
    claude.stdin.end();
    
    // Set generous timeout
    setTimeout(() => {
      claude.kill('SIGTERM');
      reject(new Error('Request timeout after 90 seconds'));
    }, 90000);
  });
}

// GET endpoint
app.get('/v1/chat/completions', async (req, res) => {
  const { prompt, messages, model } = req.query;
  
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
    const content = await executeClaudeStream(userPrompt, model);
    const responseTime = Date.now() - startTime;
    
    const actualModel = model && MODEL_MAP[model] 
      ? (model.includes('opus') ? 'claude-opus-4-1-20250805' :
         model.includes('haiku') ? 'claude-3-5-haiku-20241022' :
         'claude-sonnet-4-20250514')
      : 'claude-sonnet-4-20250514';
    
    const response = {
      id: `chatcmpl-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: actualModel,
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
    console.error('Error executing Claude:', error);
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
  const { messages, prompt, model, stream } = req.body;
  
  if (stream) {
    // SSE streaming support
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    
    let userPrompt = prompt;
    
    if (!userPrompt && messages && Array.isArray(messages)) {
      const lastUserMessage = messages
        .filter(msg => msg.role === 'user')
        .pop();
      userPrompt = lastUserMessage?.content || '';
    }
    
    if (!userPrompt) {
      res.write(`data: ${JSON.stringify({
        error: {
          message: 'Missing prompt or messages',
          type: 'invalid_request_error',
          code: 'missing_prompt'
        }
      })}\n\n`);
      res.end();
      return;
    }
    
    const selectedModel = MODEL_MAP[model] || model || DEFAULT_MODEL;
    const startTime = Date.now();
    
    const claude = spawn('claude', [
      '--print',
      '--model', selectedModel,
      '--dangerously-skip-permissions'
    ], {
      stdio: ['pipe', 'pipe', 'pipe']
    });
    
    let buffer = '';
    
    claude.stdout.on('data', (data) => {
      buffer += data.toString();
      // Send chunks as SSE
      const chunk = {
        id: `chatcmpl-${Date.now()}`,
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model: model || 'claude-sonnet-4-20250514',
        choices: [{
          index: 0,
          delta: {
            content: data.toString()
          },
          finish_reason: null
        }]
      };
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    });
    
    claude.on('close', (code) => {
      const elapsed = Date.now() - startTime;
      console.log(`[STREAM] Response time: ${elapsed}ms, Exit code: ${code}`);
      
      // Send final chunk
      const finalChunk = {
        id: `chatcmpl-${Date.now()}`,
        object: 'chat.completion.chunk',
        created: Math.floor(Date.now() / 1000),
        model: model || 'claude-sonnet-4-20250514',
        choices: [{
          index: 0,
          delta: {},
          finish_reason: 'stop'
        }]
      };
      res.write(`data: ${JSON.stringify(finalChunk)}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
    
    claude.stdin.write(userPrompt);
    claude.stdin.end();
    
    return;
  }
  
  // Non-streaming response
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
    const content = await executeClaudeStream(userPrompt, model);
    const responseTime = Date.now() - startTime;
    
    const actualModel = model && MODEL_MAP[model] 
      ? (model.includes('opus') ? 'claude-opus-4-1-20250805' :
         model.includes('haiku') ? 'claude-3-5-haiku-20241022' :
         'claude-sonnet-4-20250514')
      : 'claude-sonnet-4-20250514';
    
    const response = {
      id: `chatcmpl-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: actualModel,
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
    console.error('Error:', error);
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
        id: 'claude-opus-4-1-20250805',
        object: 'model',
        created: Math.floor(Date.now() / 1000),
        owned_by: 'anthropic',
        description: 'Claude Opus 4.1 - Most capable model'
      },
      {
        id: 'claude-sonnet-4-20250514',
        object: 'model',
        created: Math.floor(Date.now() / 1000),
        owned_by: 'anthropic',
        description: 'Claude Sonnet 4 - Balanced performance'
      },
      {
        id: 'claude-3-5-haiku-20241022',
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
  res.json({ 
    status: 'healthy', 
    timestamp: new Date().toISOString(),
    mode: 'fast-wrapper'
  });
});

// Main page
app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>Claude Fast Wrapper</title>
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { 
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
          min-height: 100vh;
          padding: 40px;
        }
        .container { max-width: 1000px; margin: 0 auto; }
        h1 { color: white; margin-bottom: 30px; font-size: 2.5rem; }
        .card { 
          background: white;
          padding: 30px;
          border-radius: 20px;
          margin-bottom: 20px;
          box-shadow: 0 20px 60px rgba(0,0,0,0.1);
        }
        .status { 
          display: inline-block;
          padding: 5px 15px;
          background: #10b981;
          color: white;
          border-radius: 20px;
          font-size: 14px;
          font-weight: 600;
          margin-left: 20px;
        }
        code {
          background: #f4f4f4;
          padding: 2px 6px;
          border-radius: 3px;
          font-family: 'SF Mono', Monaco, monospace;
        }
        .api-tester {
          margin-top: 30px;
        }
        .form-group {
          margin-bottom: 20px;
        }
        label {
          display: block;
          margin-bottom: 8px;
          font-weight: 600;
        }
        select, textarea {
          width: 100%;
          padding: 12px;
          border: 2px solid #e1e4e8;
          border-radius: 8px;
          font-size: 14px;
        }
        button {
          background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
          color: white;
          border: none;
          padding: 14px 30px;
          border-radius: 8px;
          font-size: 16px;
          font-weight: 600;
          cursor: pointer;
        }
        button:hover {
          transform: translateY(-2px);
        }
        .response {
          margin-top: 20px;
          padding: 20px;
          background: #f6f8fa;
          border-radius: 8px;
          display: none;
        }
        pre {
          white-space: pre-wrap;
          word-wrap: break-word;
        }
        .loading {
          display: none;
          color: #667eea;
          font-weight: 600;
        }
        .loading.active {
          display: block;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>⚡ Claude Fast Wrapper <span class="status">RUNNING</span></h1>
        
        <div class="card">
          <h2>🚀 Optimized for Speed</h2>
          <p>Direct Claude CLI execution with streaming support and proper model mapping.</p>
        </div>

        <div class="card">
          <h2>📦 Available Models</h2>
          <ul style="line-height: 1.8;">
            <li><code>claude-opus-4-1-20250805</code> (alias: opus)</li>
            <li><code>claude-sonnet-4-20250514</code> (alias: sonnet)</li>
            <li><code>claude-3-5-haiku-20241022</code> (alias: haiku)</li>
          </ul>
        </div>

        <div class="card">
          <h2>🧪 API Tester</h2>
          <div class="api-tester">
            <div class="form-group">
              <label for="model">Model:</label>
              <select id="model">
                <option value="haiku">Haiku (Fast)</option>
                <option value="sonnet" selected>Sonnet (Balanced)</option>
                <option value="opus">Opus (Most Capable)</option>
              </select>
            </div>
            
            <div class="form-group">
              <label for="prompt">Prompt:</label>
              <textarea id="prompt" rows="3">What is 2+2?</textarea>
            </div>
            
            <button onclick="testAPI()">Send Request</button>
            <div class="loading">⏳ Processing...</div>
            
            <div class="response" id="response">
              <h3>Response:</h3>
              <pre id="responseContent"></pre>
              <p style="margin-top: 10px; color: #666;">
                Response time: <strong id="responseTime">-</strong>ms
              </p>
            </div>
          </div>
        </div>
      </div>
      
      <script>
        async function testAPI() {
          const model = document.getElementById('model').value;
          const prompt = document.getElementById('prompt').value;
          
          document.querySelector('.loading').classList.add('active');
          document.querySelector('button').disabled = true;
          
          const startTime = Date.now();
          
          try {
            const response = await fetch('/v1/chat/completions?' + new URLSearchParams({
              model: model,
              prompt: prompt
            }));
            
            const data = await response.json();
            const responseTime = Date.now() - startTime;
            
            if (response.ok) {
              document.getElementById('responseContent').textContent = 
                data.choices[0].message.content;
              document.getElementById('responseTime').textContent = responseTime;
            } else {
              document.getElementById('responseContent').textContent = 
                'Error: ' + (data.error?.message || 'Unknown error');
              document.getElementById('responseTime').textContent = '-';
            }
            
            document.getElementById('response').style.display = 'block';
          } catch (error) {
            document.getElementById('responseContent').textContent = 
              'Network error: ' + error.message;
            document.getElementById('response').style.display = 'block';
          } finally {
            document.querySelector('.loading').classList.remove('active');
            document.querySelector('button').disabled = false;
          }
        }
      </script>
    </body>
    </html>
  `);
});

// Start server
app.listen(PORT, () => {
  console.log(`\n⚡ Claude Fast Wrapper running on http://localhost:${PORT}`);
  console.log(`\n📦 Available Models:`);
  console.log(`  - claude-opus-4-1-20250805 (opus)`);
  console.log(`  - claude-sonnet-4-20250514 (sonnet)`);
  console.log(`  - claude-3-5-haiku-20241022 (haiku)`);
  console.log(`\n🔗 Endpoints:`);
  console.log(`  - GET/POST /v1/chat/completions`);
  console.log(`  - GET /v1/models`);
  console.log(`  - GET /health`);
  console.log(`\n✅ Ready to process requests...`);
});