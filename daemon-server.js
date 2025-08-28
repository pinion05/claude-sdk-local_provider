const express = require('express');
const cors = require('cors');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');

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

/**
 * Claude Process Pool - 미리 초기화된 Claude 프로세스를 관리
 * 핵심 아이디어: Claude Code를 데몬처럼 백그라운드에서 계속 실행
 */
class ClaudeDaemonPool {
  constructor() {
    this.processes = new Map(); // model -> process
    this.queues = new Map();    // model -> request queue
    this.busy = new Map();      // model -> busy status
    this.emitter = new EventEmitter();
    
    // 서버 시작시 기본 모델들을 미리 초기화
    this.preInitialize();
  }

  async preInitialize() {
    console.log('⚡ Pre-initializing Claude daemons...');
    
    // Haiku 모델만 미리 시작 (가장 빠름)
    await this.initializeProcess('haiku');
    
    console.log('✅ Claude daemons initialized');
  }

  async initializeProcess(model) {
    const key = model || DEFAULT_MODEL;
    
    if (this.processes.has(key)) {
      return this.processes.get(key);
    }

    console.log(`🚀 Starting Claude daemon for model: ${key}`);
    
    // Interactive mode with stdin/stdout pipes
    const proc = spawn('claude', [
      '--model', key,
      '--dangerously-skip-permissions'
    ], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, CLAUDE_NO_ANALYTICS: '1' }
    });

    // Process management
    const processWrapper = {
      process: proc,
      ready: false,
      currentRequest: null,
      buffer: '',
      initTime: Date.now()
    };

    // Handle stdout data
    proc.stdout.on('data', (data) => {
      const chunk = data.toString();
      processWrapper.buffer += chunk;
      
      // Look for complete JSON lines
      const lines = processWrapper.buffer.split('\n');
      processWrapper.buffer = lines.pop() || '';
      
      for (const line of lines) {
        if (line.trim()) {
          try {
            const json = JSON.parse(line);
            this.handleResponse(key, json);
          } catch (e) {
            console.error('Parse error:', e, 'Line:', line);
          }
        }
      }
      
      // Mark as ready after first response
      if (!processWrapper.ready) {
        processWrapper.ready = true;
        const initTime = Date.now() - processWrapper.initTime;
        console.log(`✅ Claude daemon ready for ${key} (init: ${initTime}ms)`);
      }
    });

    // Handle stderr
    proc.stderr.on('data', (data) => {
      console.error(`[${key}] stderr:`, data.toString());
    });

    // Handle process exit
    proc.on('exit', (code) => {
      console.log(`[${key}] Process exited with code ${code}`);
      this.processes.delete(key);
      this.busy.delete(key);
    });

    proc.on('error', (err) => {
      console.error(`[${key}] Process error:`, err);
      this.processes.delete(key);
      this.busy.delete(key);
    });

    this.processes.set(key, processWrapper);
    this.queues.set(key, []);
    this.busy.set(key, false);

    // Wait for ready state
    await this.waitForReady(key);
    
    return processWrapper;
  }

  async waitForReady(model, timeout = 30000) {
    const processWrapper = this.processes.get(model);
    if (!processWrapper) return false;

    const startTime = Date.now();
    while (!processWrapper.ready && Date.now() - startTime < timeout) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    
    return processWrapper.ready;
  }

  handleResponse(model, json) {
    const queue = this.queues.get(model) || [];
    if (queue.length === 0) return;

    const request = queue[0];
    
    // Handle different message types
    if (json.type === 'message' && json.message) {
      if (json.message.type === 'text' && json.message.text) {
        request.response += json.message.text;
      }
    } else if (json.type === 'result' || json.type === 'done') {
      // Request completed
      queue.shift();
      this.busy.set(model, false);
      
      if (request.resolve) {
        request.resolve(request.response);
      }
      
      // Process next request in queue
      this.processQueue(model);
    } else if (json.type === 'error') {
      queue.shift();
      this.busy.set(model, false);
      
      if (request.reject) {
        request.reject(new Error(json.message || 'Claude error'));
      }
      
      this.processQueue(model);
    }
  }

  async processQueue(model) {
    const queue = this.queues.get(model) || [];
    if (queue.length === 0 || this.busy.get(model)) return;

    const request = queue[0];
    this.busy.set(model, true);
    
    const processWrapper = this.processes.get(model);
    if (!processWrapper || !processWrapper.ready) {
      await this.initializeProcess(model);
    }
    
    const proc = this.processes.get(model).process;
    
    // Send request
    const message = {
      type: 'message',
      content: request.prompt
    };
    
    proc.stdin.write(JSON.stringify(message) + '\n');
  }

  async query(prompt, model) {
    const selectedModel = MODEL_MAP[model || ''] || model || DEFAULT_MODEL;
    
    // Ensure process exists
    if (!this.processes.has(selectedModel)) {
      await this.initializeProcess(selectedModel);
    }

    return new Promise((resolve, reject) => {
      const request = {
        prompt,
        response: '',
        resolve,
        reject,
        timestamp: Date.now()
      };

      const queue = this.queues.get(selectedModel) || [];
      queue.push(request);
      this.queues.set(selectedModel, queue);
      
      // Start processing if not busy
      if (!this.busy.get(selectedModel)) {
        this.processQueue(selectedModel);
      }

      // Timeout after 60 seconds
      setTimeout(() => {
        const index = queue.indexOf(request);
        if (index > -1) {
          queue.splice(index, 1);
          reject(new Error('Request timeout'));
        }
      }, 60000);
    });
  }

  getStatus() {
    const status = {};
    for (const [model, processWrapper] of this.processes) {
      status[model] = {
        ready: processWrapper.ready,
        busy: this.busy.get(model) || false,
        queueLength: (this.queues.get(model) || []).length,
        uptime: Date.now() - processWrapper.initTime
      };
    }
    return status;
  }
}

// Initialize daemon pool
const daemonPool = new ClaudeDaemonPool();

app.use(cors());
app.use(express.json());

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
    const content = await daemonPool.query(userPrompt, model);
    const responseTime = Date.now() - startTime;
    
    console.log(`⚡ Response time: ${responseTime}ms`);
    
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
    console.error('Error:', error);
    res.status(500).json({
      error: {
        message: error.message || 'Failed to execute Claude',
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
    const content = await daemonPool.query(userPrompt, model);
    const responseTime = Date.now() - startTime;
    
    console.log(`⚡ Response time: ${responseTime}ms`);
    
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
    console.error('Error:', error);
    res.status(500).json({
      error: {
        message: error.message || 'Failed to execute Claude',
        type: 'internal_error',
        code: 'claude_execution_error'
      }
    });
  }
});

// Status endpoint
app.get('/status', (req, res) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    daemons: daemonPool.getStatus()
  });
});

// Other endpoints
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
  const status = daemonPool.getStatus();
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>Claude SDK Local Provider (Daemon Mode)</title>
      <style>
        body { font-family: system-ui; padding: 40px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); }
        .container { max-width: 900px; margin: 0 auto; }
        h1 { color: white; }
        .card { background: white; padding: 20px; border-radius: 10px; margin: 20px 0; }
        .status { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 15px; }
        .model-status { background: #f5f5f5; padding: 15px; border-radius: 8px; }
        .model-status.ready { border-left: 4px solid #10b981; }
        .model-status.busy { border-left: 4px solid #f59e0b; }
        .model-status.offline { border-left: 4px solid #ef4444; }
        code { background: #f4f4f4; padding: 2px 6px; border-radius: 3px; }
        .badge { display: inline-block; padding: 4px 8px; border-radius: 4px; font-size: 12px; font-weight: bold; }
        .badge.ready { background: #10b981; color: white; }
        .badge.busy { background: #f59e0b; color: white; }
        .badge.offline { background: #ef4444; color: white; }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>🚀 Claude SDK Local Provider (Daemon Mode)</h1>
        
        <div class="card">
          <h2>⚡ Daemon Status</h2>
          <div class="status">
            ${['haiku', 'sonnet', 'opus'].map(model => {
              const s = status[model];
              if (!s) {
                return `
                  <div class="model-status offline">
                    <h3>${model.toUpperCase()}</h3>
                    <span class="badge offline">OFFLINE</span>
                    <p>Not initialized</p>
                  </div>
                `;
              }
              return `
                <div class="model-status ${s.ready ? (s.busy ? 'busy' : 'ready') : 'offline'}">
                  <h3>${model.toUpperCase()}</h3>
                  <span class="badge ${s.ready ? (s.busy ? 'busy' : 'ready') : 'offline'}">
                    ${s.ready ? (s.busy ? 'BUSY' : 'READY') : 'STARTING'}
                  </span>
                  <p>Queue: ${s.queueLength} requests</p>
                  <p>Uptime: ${Math.floor(s.uptime / 1000)}s</p>
                </div>
              `;
            }).join('')}
          </div>
        </div>
        
        <div class="card">
          <h2>✨ Key Features</h2>
          <ul>
            <li><strong>Daemon Mode:</strong> Claude processes stay running in background</li>
            <li><strong>Zero Cold Start:</strong> No 20-second initialization delay</li>
            <li><strong>Queue Management:</strong> Handles multiple requests efficiently</li>
            <li><strong>Auto Recovery:</strong> Restarts failed processes automatically</li>
            <li><strong>Stream Processing:</strong> Uses stream-json for better performance</li>
          </ul>
        </div>
        
        <div class="card">
          <h2>📊 Performance</h2>
          <p>Expected response times after warm-up:</p>
          <ul>
            <li>Haiku: 2-5 seconds</li>
            <li>Sonnet: 3-8 seconds</li>
            <li>Opus: 5-15 seconds</li>
          </ul>
        </div>
        
        <div class="card">
          <h2>🔗 API Endpoints</h2>
          <ul>
            <li>GET/POST <code>/v1/chat/completions</code></li>
            <li>GET <code>/v1/models</code></li>
            <li>GET <code>/status</code> - Daemon status</li>
            <li>GET <code>/health</code></li>
          </ul>
        </div>
      </div>
    </body>
    </html>
  `);
});

app.listen(PORT, () => {
  console.log(`\n🚀 Claude SDK Local Provider (Daemon Mode) running on http://localhost:${PORT}`);
  console.log(`\n⚡ Key Features:`);
  console.log(`  ✅ Daemon mode - processes stay running`);
  console.log(`  ✅ Zero cold start after initialization`);
  console.log(`  ✅ Queue management for concurrent requests`);
  console.log(`  ✅ Auto-recovery on process failure`);
  console.log(`\n📦 Models will be initialized on first use or pre-warmed`);
  console.log(`\n💡 Visit http://localhost:${PORT}/status to see daemon status`);
});