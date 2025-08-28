import express from 'express';
import cors from 'cors';
import { claude } from '@instantlyeasy/claude-code-sdk-ts';
import sqlite3 from 'sqlite3';
import path from 'path';
import fs from 'fs';

const app = express();
const PORT = process.env.PORT || 1234;

// Initialize SQLite for session management
const dbPath = path.join(__dirname, 'sessions.db');
const db = new sqlite3.Database(dbPath);

// Wrapper functions for database operations
function dbRun(query: string, ...params: any[]): Promise<void> {
  return new Promise((resolve, reject) => {
    db.run(query, params, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function dbGet(query: string, ...params: any[]): Promise<any> {
  return new Promise((resolve, reject) => {
    db.get(query, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

function dbAll(query: string, ...params: any[]): Promise<any[]> {
  return new Promise((resolve, reject) => {
    db.all(query, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

// Model mapping to exact IDs
const MODEL_MAP: Record<string, string> = {
  'gpt-4': 'claude-opus-4-1-20250805',
  'gpt-4-turbo': 'claude-opus-4-1-20250805',
  'claude-opus': 'claude-opus-4-1-20250805',
  'claude-opus-4': 'claude-opus-4-1-20250805',
  'claude-opus-4-1': 'claude-opus-4-1-20250805',
  'opus': 'claude-opus-4-1-20250805',
  
  'gpt-3.5-turbo': 'claude-sonnet-4-20250514',
  'claude-sonnet': 'claude-sonnet-4-20250514',
  'claude-sonnet-4': 'claude-sonnet-4-20250514',
  'sonnet': 'claude-sonnet-4-20250514',
  
  'claude-haiku': 'claude-3-5-haiku-20241022',
  'claude-3-5-haiku': 'claude-3-5-haiku-20241022',
  'claude-haiku-3-5': 'claude-3-5-haiku-20241022',
  'haiku': 'claude-3-5-haiku-20241022'
};

const DEFAULT_MODEL = 'claude-sonnet-4-20250514';

// Model alias mapping for SDK
const SDK_MODEL_MAP: Record<string, 'opus' | 'sonnet' | 'haiku'> = {
  'claude-opus-4-1-20250805': 'opus',
  'claude-sonnet-4-20250514': 'sonnet',
  'claude-3-5-haiku-20241022': 'haiku'
};

// Session cache
const sessionCache = new Map<string, any>();

app.use(cors());
app.use(express.json());

// Initialize database
async function initDatabase() {
  await dbRun(`
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      model TEXT,
      created_at INTEGER,
      last_accessed INTEGER,
      context TEXT
    )
  `);
  console.log('✅ Database initialized');
}

// Get or create session
async function getOrCreateSession(sessionId: string, model: string) {
  // Check memory cache first
  if (sessionCache.has(sessionId)) {
    const session = sessionCache.get(sessionId);
    await dbRun('UPDATE sessions SET last_accessed = ? WHERE id = ?', Date.now(), sessionId);
    return session;
  }

  // Check database
  const dbSession = await dbGet('SELECT * FROM sessions WHERE id = ?', sessionId) as any;
  if (dbSession) {
    // Restore session from database
    const sdkModel = SDK_MODEL_MAP[model] || 'sonnet';
    const session = claude()
      .withModel(sdkModel)
      .skipPermissions();
    
    sessionCache.set(sessionId, session);
    await dbRun('UPDATE sessions SET last_accessed = ? WHERE id = ?', Date.now(), sessionId);
    return session;
  }

  // Create new session
  const sdkModel = SDK_MODEL_MAP[model] || 'sonnet';
  const session = claude()
    .withModel(sdkModel)
    .skipPermissions();
  
  await dbRun(
    'INSERT INTO sessions (id, model, created_at, last_accessed) VALUES (?, ?, ?, ?)',
    sessionId, model, Date.now(), Date.now()
  );
  
  sessionCache.set(sessionId, session);
  return session;
}

// Clean old sessions (run every 10 minutes)
async function cleanOldSessions() {
  const oneHourAgo = Date.now() - (60 * 60 * 1000);
  await dbRun('DELETE FROM sessions WHERE last_accessed < ?', oneHourAgo);
  
  // Clean memory cache
  for (const [sessionId, _] of sessionCache) {
    const session = await dbGet('SELECT * FROM sessions WHERE id = ?', sessionId) as any;
    if (!session) {
      sessionCache.delete(sessionId);
    }
  }
}

// Execute query with SDK
async function executeWithSDK(prompt: string, model: string, sessionId?: string): Promise<string> {
  try {
    const resolvedModel = MODEL_MAP[model] || model || DEFAULT_MODEL;
    const sdkModel = SDK_MODEL_MAP[resolvedModel] || 'sonnet';
    
    console.log(`Executing with model: ${resolvedModel} (SDK: ${sdkModel})`);
    const startTime = Date.now();
    
    let session;
    if (sessionId) {
      session = await getOrCreateSession(sessionId, resolvedModel);
    } else {
      // One-off query without session
      session = claude()
        .withModel(sdkModel)
        .skipPermissions();
    }
    
    // Execute query
    const response = await session
      .query(prompt)
      .asText();
    
    const elapsed = Date.now() - startTime;
    console.log(`✅ Response received in ${elapsed}ms`);
    
    return response;
  } catch (error: any) {
    console.error('SDK execution error:', error);
    throw error;
  }
}

// GET endpoint
app.get('/v1/chat/completions', async (req, res) => {
  const { prompt, messages, model, session_id } = req.query;
  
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
    const content = await executeWithSDK(userPrompt, model as string, session_id as string);
    const responseTime = Date.now() - startTime;
    
    const response = {
      id: `chatcmpl-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: MODEL_MAP[model as string] || model || DEFAULT_MODEL,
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
      response_time_ms: responseTime,
      session_id: session_id
    };
    
    res.json(response);
  } catch (error: any) {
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

// POST endpoint
app.post('/v1/chat/completions', async (req, res) => {
  const { messages, prompt, model, session_id, stream } = req.body;
  
  if (stream) {
    return res.status(501).json({
      error: {
        message: 'Streaming not yet implemented',
        type: 'not_implemented',
        code: 'streaming_not_supported'
      }
    });
  }
  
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
    const content = await executeWithSDK(userPrompt, model, session_id);
    const responseTime = Date.now() - startTime;
    
    const response = {
      id: `chatcmpl-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: MODEL_MAP[model] || model || DEFAULT_MODEL,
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
      response_time_ms: responseTime,
      session_id: session_id
    };
    
    res.json(response);
  } catch (error: any) {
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

// Session management endpoints
app.get('/v1/sessions', async (req, res) => {
  const sessions = await dbAll('SELECT * FROM sessions ORDER BY last_accessed DESC');
  res.json({ sessions });
});

app.delete('/v1/sessions/:id', async (req, res) => {
  const { id } = req.params;
  await dbRun('DELETE FROM sessions WHERE id = ?', id);
  sessionCache.delete(id);
  res.json({ success: true });
});

// Health check
app.get('/health', (req, res) => {
  res.json({ 
    status: 'healthy', 
    timestamp: new Date().toISOString(),
    sessions_in_cache: sessionCache.size
  });
});

// Main page with API tester
app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>Claude SDK Wrapper</title>
      <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { 
          font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
          background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
          min-height: 100vh;
          padding: 40px;
        }
        .container { 
          max-width: 1000px; 
          margin: 0 auto;
        }
        h1 {
          color: white;
          margin-bottom: 30px;
          font-size: 2.5rem;
        }
        .card { 
          background: white;
          padding: 30px;
          border-radius: 20px;
          margin-bottom: 20px;
          box-shadow: 0 20px 60px rgba(0,0,0,0.1);
        }
        .features {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
          gap: 20px;
          margin: 20px 0;
        }
        .feature {
          padding: 15px;
          background: #f8f9fa;
          border-radius: 10px;
        }
        .feature h3 {
          color: #667eea;
          margin-bottom: 10px;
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
          color: #333;
        }
        select, textarea, input {
          width: 100%;
          padding: 12px;
          border: 2px solid #e1e4e8;
          border-radius: 8px;
          font-size: 14px;
          font-family: inherit;
        }
        select:focus, textarea:focus, input:focus {
          outline: none;
          border-color: #667eea;
        }
        textarea {
          min-height: 120px;
          resize: vertical;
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
          transition: transform 0.2s;
        }
        button:hover {
          transform: translateY(-2px);
        }
        button:disabled {
          opacity: 0.6;
          cursor: not-allowed;
        }
        .response {
          margin-top: 30px;
          padding: 20px;
          background: #f6f8fa;
          border-radius: 8px;
          border: 2px solid #e1e4e8;
        }
        .response h3 {
          margin-bottom: 15px;
          color: #333;
        }
        .response pre {
          white-space: pre-wrap;
          word-wrap: break-word;
          font-family: 'SF Mono', Monaco, 'Courier New', monospace;
          font-size: 14px;
          line-height: 1.5;
        }
        .loading {
          display: none;
          color: #667eea;
          font-weight: 600;
          margin-top: 15px;
        }
        .loading.active {
          display: block;
        }
        .session-info {
          display: flex;
          gap: 15px;
          align-items: center;
          padding: 15px;
          background: #f0f4ff;
          border-radius: 8px;
          margin-bottom: 20px;
        }
        .session-badge {
          background: #667eea;
          color: white;
          padding: 4px 12px;
          border-radius: 20px;
          font-size: 12px;
          font-weight: 600;
        }
        code {
          background: #f4f4f4;
          padding: 2px 6px;
          border-radius: 3px;
          font-family: 'SF Mono', Monaco, monospace;
        }
        .metrics {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 15px;
          margin-top: 20px;
        }
        .metric {
          text-align: center;
          padding: 15px;
          background: #f8f9fa;
          border-radius: 8px;
        }
        .metric-value {
          font-size: 24px;
          font-weight: bold;
          color: #667eea;
        }
        .metric-label {
          font-size: 12px;
          color: #666;
          margin-top: 5px;
        }
      </style>
    </head>
    <body>
      <div class="container">
        <h1>🚀 Claude SDK Wrapper</h1>
        
        <div class="card">
          <h2>✨ Features</h2>
          <div class="features">
            <div class="feature">
              <h3>⚡ Fast Response</h3>
              <p>Using TypeScript SDK for optimized performance</p>
            </div>
            <div class="feature">
              <h3>💾 Session Persistence</h3>
              <p>SQLite-backed session management</p>
            </div>
            <div class="feature">
              <h3>🔄 Process Caching</h3>
              <p>In-memory cache for active sessions</p>
            </div>
            <div class="feature">
              <h3>🎯 Exact Models</h3>
              <p>Uses precise model IDs for consistency</p>
            </div>
          </div>
        </div>

        <div class="card">
          <h2>📦 Available Models</h2>
          <ul style="line-height: 1.8;">
            <li><code>claude-opus-4-1-20250805</code> - Most capable model (alias: opus)</li>
            <li><code>claude-sonnet-4-20250514</code> - Balanced performance (alias: sonnet)</li>
            <li><code>claude-3-5-haiku-20241022</code> - Fast and efficient (alias: haiku)</li>
          </ul>
        </div>

        <div class="card">
          <h2>🧪 API Tester</h2>
          
          <div class="session-info">
            <span>Session ID:</span>
            <span id="sessionId" class="session-badge">Not set</span>
            <button onclick="generateSessionId()">Generate New</button>
          </div>

          <div class="api-tester">
            <div class="form-group">
              <label for="model">Model:</label>
              <select id="model">
                <option value="claude-opus-4-1-20250805">Claude Opus 4.1 (Most Capable)</option>
                <option value="claude-sonnet-4-20250514" selected>Claude Sonnet 4 (Balanced)</option>
                <option value="claude-3-5-haiku-20241022">Claude Haiku 3.5 (Fast)</option>
              </select>
            </div>
            
            <div class="form-group">
              <label for="prompt">Prompt:</label>
              <textarea id="prompt" placeholder="Enter your prompt here...">What is 2+2?</textarea>
            </div>
            
            <div class="form-group">
              <label>
                <input type="checkbox" id="useSession"> Use Session (maintains context)
              </label>
            </div>
            
            <button onclick="testAPI()">Send Request</button>
            <div class="loading">⏳ Processing request...</div>
            
            <div class="response" id="response" style="display: none;">
              <h3>Response:</h3>
              <pre id="responseContent"></pre>
              <div class="metrics">
                <div class="metric">
                  <div class="metric-value" id="responseTime">-</div>
                  <div class="metric-label">Response Time</div>
                </div>
                <div class="metric">
                  <div class="metric-value" id="tokenCount">-</div>
                  <div class="metric-label">Total Tokens</div>
                </div>
                <div class="metric">
                  <div class="metric-value" id="modelUsed">-</div>
                  <div class="metric-label">Model</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      
      <script>
        let currentSessionId = null;
        
        function generateSessionId() {
          currentSessionId = 'session-' + Date.now() + '-' + Math.random().toString(36).substr(2, 9);
          document.getElementById('sessionId').textContent = currentSessionId;
        }
        
        async function testAPI() {
          const model = document.getElementById('model').value;
          const prompt = document.getElementById('prompt').value;
          const useSession = document.getElementById('useSession').checked;
          
          if (!prompt) {
            alert('Please enter a prompt');
            return;
          }
          
          document.querySelector('.loading').classList.add('active');
          document.querySelector('button').disabled = true;
          
          try {
            const params = new URLSearchParams({
              model: model,
              prompt: prompt
            });
            
            if (useSession && currentSessionId) {
              params.append('session_id', currentSessionId);
            }
            
            const response = await fetch('/v1/chat/completions?' + params);
            const data = await response.json();
            
            if (response.ok) {
              document.getElementById('responseContent').textContent = 
                data.choices[0].message.content;
              document.getElementById('responseTime').textContent = 
                (data.response_time_ms || '-') + 'ms';
              document.getElementById('tokenCount').textContent = 
                data.usage?.total_tokens || '-';
              document.getElementById('modelUsed').textContent = 
                data.model.split('-')[1].toUpperCase();
              document.getElementById('response').style.display = 'block';
            } else {
              document.getElementById('responseContent').textContent = 
                'Error: ' + (data.error?.message || 'Unknown error');
              document.getElementById('response').style.display = 'block';
            }
          } catch (error) {
            document.getElementById('responseContent').textContent = 
              'Network error: ' + error.message;
            document.getElementById('response').style.display = 'block';
          } finally {
            document.querySelector('.loading').classList.remove('active');
            document.querySelector('button').disabled = false;
          }
        }
        
        // Generate initial session ID
        generateSessionId();
      </script>
    </body>
    </html>
  `);
});

// Start server
async function start() {
  await initDatabase();
  
  // Set up periodic cleanup
  setInterval(cleanOldSessions, 10 * 60 * 1000); // Every 10 minutes
  
  app.listen(PORT, () => {
    console.log(`\n🚀 Claude SDK Wrapper running on http://localhost:${PORT}`);
    console.log(`\n✨ Features:`);
    console.log(`  - TypeScript SDK for fast execution`);
    console.log(`  - SQLite session persistence`);
    console.log(`  - In-memory session caching`);
    console.log(`  - OpenAI-compatible API`);
    console.log(`\n📦 Models:`);
    console.log(`  - claude-opus-4-1-20250805 (opus)`);
    console.log(`  - claude-sonnet-4-20250514 (sonnet)`);
    console.log(`  - claude-3-5-haiku-20241022 (haiku)`);
    console.log(`\n🔗 Endpoints:`);
    console.log(`  - GET/POST /v1/chat/completions`);
    console.log(`  - GET /v1/models`);
    console.log(`  - GET /v1/sessions`);
    console.log(`  - DELETE /v1/sessions/:id`);
    console.log(`  - GET /health`);
  });
}

start().catch(console.error);