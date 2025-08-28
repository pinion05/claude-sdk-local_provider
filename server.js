const express = require('express');
const cors = require('cors');
const { exec } = require('child_process');
const { promisify } = require('util');
const execAsync = promisify(exec);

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

app.use(cors());
app.use(express.json());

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
    const escapedPrompt = userPrompt.replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/`/g, '\\`');
    const selectedModel = MODEL_MAP[model] || model || DEFAULT_MODEL;
    
    const command = `echo "${escapedPrompt}" | claude --print --model ${selectedModel} --dangerously-skip-permissions`;
    console.log(`Executing: ${command}`);
    
    const { stdout, stderr } = await execAsync(command, {
      maxBuffer: 1024 * 1024 * 10,
      timeout: 60000
    });
    
    if (stderr && !stdout) {
      throw new Error(stderr);
    }
    
    // Use stdout directly
    const content = stdout;
    
    const response = {
      id: `chatcmpl-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: model || 'claude-sonnet-4',
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: content || stdout || stderr
        },
        finish_reason: 'stop'
      }],
      usage: {
        prompt_tokens: userPrompt.length,
        completion_tokens: content.length,
        total_tokens: userPrompt.length + content.length
      }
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
    const escapedPrompt = userPrompt.replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/`/g, '\\`');
    const selectedModel = MODEL_MAP[model] || model || DEFAULT_MODEL;
    
    const command = `echo "${escapedPrompt}" | claude --print --model ${selectedModel} --dangerously-skip-permissions`;
    console.log(`Executing: ${command}`);
    
    const { stdout, stderr } = await execAsync(command, {
      maxBuffer: 1024 * 1024 * 10,
      timeout: 60000
    });
    
    if (stderr && !stdout) {
      throw new Error(stderr);
    }
    
    // Use stdout directly
    const content = stdout;
    
    const response = {
      id: `chatcmpl-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: model || 'claude-sonnet-4',
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: content || stdout || stderr
        },
        finish_reason: 'stop'
      }],
      usage: {
        prompt_tokens: userPrompt.length,
        completion_tokens: content.length,
        total_tokens: userPrompt.length + content.length
      }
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

app.get('/', (req, res) => {
  const html = `
<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Claude SDK Local Provider</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            min-height: 100vh;
            padding: 20px;
        }
        .container {
            max-width: 1200px;
            margin: 0 auto;
        }
        .header {
            text-align: center;
            color: white;
            margin-bottom: 40px;
        }
        .header h1 {
            font-size: 2.5rem;
            margin-bottom: 10px;
        }
        .header p {
            font-size: 1.1rem;
            opacity: 0.9;
        }
        .card {
            background: white;
            border-radius: 12px;
            padding: 30px;
            margin-bottom: 20px;
            box-shadow: 0 10px 30px rgba(0,0,0,0.1);
        }
        .card h2 {
            color: #333;
            margin-bottom: 20px;
            padding-bottom: 10px;
            border-bottom: 2px solid #f0f0f0;
        }
        .model-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
            gap: 20px;
            margin-bottom: 30px;
        }
        .model-card {
            border: 2px solid #e0e0e0;
            border-radius: 8px;
            padding: 15px;
            transition: all 0.3s ease;
        }
        .model-card:hover {
            border-color: #667eea;
            transform: translateY(-2px);
            box-shadow: 0 5px 15px rgba(102, 126, 234, 0.1);
        }
        .model-card h3 {
            color: #667eea;
            margin-bottom: 8px;
        }
        .model-card code {
            background: #f5f5f5;
            padding: 2px 6px;
            border-radius: 4px;
            font-size: 0.9rem;
        }
        .endpoint-section {
            margin-bottom: 30px;
        }
        .endpoint {
            background: #f8f9fa;
            border-left: 4px solid #667eea;
            padding: 15px;
            margin-bottom: 15px;
            border-radius: 4px;
        }
        .endpoint h3 {
            color: #333;
            margin-bottom: 10px;
        }
        .endpoint code {
            background: #fff;
            padding: 10px;
            border: 1px solid #e0e0e0;
            border-radius: 4px;
            display: block;
            margin: 10px 0;
            font-family: 'Courier New', monospace;
            overflow-x: auto;
        }
        .method {
            display: inline-block;
            padding: 4px 8px;
            border-radius: 4px;
            font-weight: bold;
            font-size: 0.85rem;
            margin-right: 10px;
        }
        .method.get { background: #28a745; color: white; }
        .method.post { background: #007bff; color: white; }
        .tester-section {
            background: #f8f9fa;
            padding: 20px;
            border-radius: 8px;
        }
        .tester-section h3 {
            margin-bottom: 20px;
            color: #333;
        }
        .form-group {
            margin-bottom: 15px;
        }
        .form-group label {
            display: block;
            margin-bottom: 5px;
            font-weight: 600;
            color: #555;
        }
        .form-group select,
        .form-group textarea,
        .form-group input {
            width: 100%;
            padding: 10px;
            border: 2px solid #e0e0e0;
            border-radius: 6px;
            font-size: 14px;
            transition: border-color 0.3s;
        }
        .form-group select:focus,
        .form-group textarea:focus,
        .form-group input:focus {
            outline: none;
            border-color: #667eea;
        }
        .form-group textarea {
            min-height: 100px;
            resize: vertical;
        }
        .btn {
            background: #667eea;
            color: white;
            padding: 12px 30px;
            border: none;
            border-radius: 6px;
            font-size: 16px;
            font-weight: 600;
            cursor: pointer;
            transition: all 0.3s;
        }
        .btn:hover {
            background: #5a67d8;
            transform: translateY(-2px);
            box-shadow: 0 5px 15px rgba(102, 126, 234, 0.3);
        }
        .btn:disabled {
            background: #ccc;
            cursor: not-allowed;
            transform: none;
        }
        .response-area {
            margin-top: 20px;
            padding: 15px;
            background: #fff;
            border: 2px solid #e0e0e0;
            border-radius: 6px;
            min-height: 100px;
            white-space: pre-wrap;
            font-family: 'Courier New', monospace;
            font-size: 14px;
            display: none;
        }
        .response-area.show {
            display: block;
        }
        .response-area.error {
            border-color: #dc3545;
            background: #fff5f5;
        }
        .response-area.success {
            border-color: #28a745;
            background: #f8fff9;
        }
        .loading {
            display: none;
            text-align: center;
            margin: 20px 0;
        }
        .loading.show {
            display: block;
        }
        .spinner {
            border: 3px solid #f3f3f3;
            border-top: 3px solid #667eea;
            border-radius: 50%;
            width: 40px;
            height: 40px;
            animation: spin 1s linear infinite;
            margin: 0 auto;
        }
        @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
        }
        .tabs {
            display: flex;
            gap: 10px;
            margin-bottom: 20px;
        }
        .tab {
            padding: 8px 16px;
            background: #e0e0e0;
            border: none;
            border-radius: 6px;
            cursor: pointer;
            font-weight: 600;
            transition: all 0.3s;
        }
        .tab.active {
            background: #667eea;
            color: white;
        }
        .tab-content {
            display: none;
        }
        .tab-content.active {
            display: block;
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h1>🤖 Claude SDK Local Provider</h1>
            <p>OpenAI API 호환 Claude CLI 래퍼 서버</p>
        </div>

        <div class="card">
            <h2>📦 지원 모델</h2>
            <div class="model-grid">
                <div class="model-card">
                    <h3>Claude Opus 4.1</h3>
                    <p>가장 강력한 추론 능력</p>
                    <code>claude-opus-4-1</code>
                </div>
                <div class="model-card">
                    <h3>Claude Sonnet 4</h3>
                    <p>균형잡힌 성능 (기본값)</p>
                    <code>claude-sonnet-4</code>
                </div>
                <div class="model-card">
                    <h3>Claude Haiku 3.5</h3>
                    <p>빠르고 효율적</p>
                    <code>claude-haiku-3-5</code>
                </div>
            </div>
        </div>

        <div class="card">
            <h2>🚀 API 엔드포인트</h2>
            <div class="endpoint-section">
                <div class="endpoint">
                    <h3><span class="method get">GET</span>/v1/chat/completions</h3>
                    <p>간단한 텍스트 완성 요청</p>
                    <code>curl "http://localhost:1234/v1/chat/completions?prompt=안녕하세요&model=claude-opus-4-1"</code>
                </div>
                
                <div class="endpoint">
                    <h3><span class="method post">POST</span>/v1/chat/completions</h3>
                    <p>OpenAI 형식의 메시지 기반 요청</p>
                    <code>curl -X POST http://localhost:1234/v1/chat/completions \\
  -H "Content-Type: application/json" \\
  -d '{"model":"claude-sonnet-4","messages":[{"role":"user","content":"안녕하세요"}]}'</code>
                </div>

                <div class="endpoint">
                    <h3><span class="method get">GET</span>/v1/models</h3>
                    <p>사용 가능한 모델 목록 조회</p>
                    <code>curl http://localhost:1234/v1/models</code>
                </div>
            </div>
        </div>

        <div class="card">
            <h2>🧪 API 테스터</h2>
            <div class="tester-section">
                <div class="tabs">
                    <button class="tab active" onclick="switchTab('simple')">간단한 테스트</button>
                    <button class="tab" onclick="switchTab('advanced')">고급 테스트</button>
                </div>

                <div id="simple-tab" class="tab-content active">
                    <div class="form-group">
                        <label for="simple-model">모델 선택:</label>
                        <select id="simple-model">
                            <option value="claude-sonnet-4">Claude Sonnet 4 (기본)</option>
                            <option value="claude-opus-4-1">Claude Opus 4.1</option>
                            <option value="claude-haiku-3-5">Claude Haiku 3.5</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label for="simple-prompt">프롬프트:</label>
                        <textarea id="simple-prompt" placeholder="여기에 질문을 입력하세요...">안녕하세요! 간단한 자기소개를 해주세요.</textarea>
                    </div>
                    <button class="btn" onclick="testSimpleAPI()">테스트 실행</button>
                </div>

                <div id="advanced-tab" class="tab-content">
                    <div class="form-group">
                        <label for="adv-method">메소드:</label>
                        <select id="adv-method" onchange="updateAdvancedForm()">
                            <option value="GET">GET</option>
                            <option value="POST">POST</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label for="adv-endpoint">엔드포인트:</label>
                        <input id="adv-endpoint" value="/v1/chat/completions" />
                    </div>
                    <div class="form-group" id="adv-body-group">
                        <label for="adv-body">Request Body (JSON):</label>
                        <textarea id="adv-body">{
  "model": "claude-sonnet-4",
  "messages": [
    {"role": "user", "content": "안녕하세요!"}
  ]
}</textarea>
                    </div>
                    <button class="btn" onclick="testAdvancedAPI()">테스트 실행</button>
                </div>

                <div class="loading">
                    <div class="spinner"></div>
                    <p style="margin-top: 10px;">응답을 기다리는 중...</p>
                </div>
                <div id="response" class="response-area"></div>
            </div>
        </div>

        <div class="card">
            <h2>💻 OpenAI SDK 사용 예시</h2>
            <div class="endpoint-section">
                <code>const OpenAI = require('openai');

const openai = new OpenAI({
  apiKey: 'dummy-key',
  baseURL: 'http://localhost:1234/v1'
});

const response = await openai.chat.completions.create({
  model: 'claude-opus-4-1',
  messages: [
    { role: 'user', content: '코딩 도와주세요' }
  ]
});

console.log(response.choices[0].message.content);</code>
            </div>
        </div>
    </div>

    <script>
        function switchTab(tab) {
            document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
            
            if (tab === 'simple') {
                document.querySelector('.tab:first-child').classList.add('active');
                document.getElementById('simple-tab').classList.add('active');
            } else {
                document.querySelector('.tab:last-child').classList.add('active');
                document.getElementById('advanced-tab').classList.add('active');
            }
        }

        function updateAdvancedForm() {
            const method = document.getElementById('adv-method').value;
            const bodyGroup = document.getElementById('adv-body-group');
            
            if (method === 'GET') {
                bodyGroup.style.display = 'none';
                document.getElementById('adv-endpoint').value = '/v1/chat/completions?prompt=테스트&model=claude-sonnet-4';
            } else {
                bodyGroup.style.display = 'block';
                document.getElementById('adv-endpoint').value = '/v1/chat/completions';
            }
        }

        async function testSimpleAPI() {
            const model = document.getElementById('simple-model').value;
            const prompt = document.getElementById('simple-prompt').value;
            
            if (!prompt) {
                alert('프롬프트를 입력해주세요');
                return;
            }

            showLoading(true);
            hideResponse();

            try {
                const response = await fetch('/v1/chat/completions', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        model: model,
                        messages: [
                            { role: 'user', content: prompt }
                        ]
                    })
                });

                const data = await response.json();
                
                if (response.ok) {
                    showResponse(JSON.stringify(data, null, 2), 'success');
                } else {
                    showResponse(JSON.stringify(data, null, 2), 'error');
                }
            } catch (error) {
                showResponse('Error: ' + error.message, 'error');
            } finally {
                showLoading(false);
            }
        }

        async function testAdvancedAPI() {
            const method = document.getElementById('adv-method').value;
            const endpoint = document.getElementById('adv-endpoint').value;
            
            showLoading(true);
            hideResponse();

            try {
                let options = {
                    method: method,
                    headers: {}
                };

                if (method === 'POST') {
                    const body = document.getElementById('adv-body').value;
                    options.headers['Content-Type'] = 'application/json';
                    options.body = body;
                }

                const response = await fetch(endpoint, options);
                const data = await response.json();
                
                if (response.ok) {
                    showResponse(JSON.stringify(data, null, 2), 'success');
                } else {
                    showResponse(JSON.stringify(data, null, 2), 'error');
                }
            } catch (error) {
                showResponse('Error: ' + error.message, 'error');
            } finally {
                showLoading(false);
            }
        }

        function showLoading(show) {
            const loading = document.querySelector('.loading');
            if (show) {
                loading.classList.add('show');
            } else {
                loading.classList.remove('show');
            }
        }

        function showResponse(content, type) {
            const responseEl = document.getElementById('response');
            responseEl.textContent = content;
            responseEl.className = 'response-area show ' + type;
        }

        function hideResponse() {
            const responseEl = document.getElementById('response');
            responseEl.classList.remove('show');
            responseEl.textContent = '';
        }
    </script>
</body>
</html>
  `;
  res.send(html);
});

app.get('/health', (req, res) => {
  res.json({ status: 'healthy', timestamp: new Date().toISOString() });
});

app.listen(PORT, () => {
  console.log(`Claude SDK Local Provider Server running on http://localhost:${PORT}`);
  console.log(`\nAvailable Models:`);
  console.log(`  - claude-opus-4-1 (alias: opus)`);
  console.log(`  - claude-sonnet-4 (alias: sonnet) [Default]`);
  console.log(`  - claude-haiku-3-5 (alias: haiku)`);
  console.log(`\nOpenAI Compatible endpoints:`);
  console.log(`  - GET  /v1/chat/completions?prompt={your_prompt}&model={model_name}`);
  console.log(`  - POST /v1/chat/completions`);
  console.log(`  - GET  /v1/models`);
  console.log(`  - GET  /health`);
});