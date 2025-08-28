# Claude SDK Local Provider

OpenAI API 호환 로컬 서버로 Claude CLI를 래핑합니다. 여러 Claude 모델을 선택하여 사용할 수 있습니다.

## 설치

```bash
npm install
```

## 실행

```bash
npm start
# 또는
node server.js
```

서버는 기본적으로 `http://localhost:1234`에서 실행됩니다.

## 지원 모델

- **claude-opus-4-1**: Claude Opus 4.1 (가장 강력한 모델)
- **claude-sonnet-4**: Claude Sonnet 4 (균형잡힌 성능)  
- **claude-haiku-3-5**: Claude Haiku 3.5 (빠르고 효율적)

## API 엔드포인트

### GET /v1/chat/completions
Claude CLI를 실행하고 결과를 반환합니다.

**Query Parameters:**
- `prompt` (string, required): Claude에 전달할 프롬프트
- `model` (string, optional): 사용할 모델 (기본값: claude-sonnet-4)

**예시:**
```bash
# 기본 모델 사용
curl "http://localhost:1234/v1/chat/completions?prompt=안녕하세요"

# Opus 모델 사용
curl "http://localhost:1234/v1/chat/completions?prompt=안녕하세요&model=claude-opus-4-1"

# Haiku 모델 사용  
curl "http://localhost:1234/v1/chat/completions?prompt=안녕하세요&model=claude-haiku-3-5"
```

### POST /v1/chat/completions
OpenAI 형식의 메시지를 받아 Claude CLI를 실행합니다.

**Request Body:**
```json
{
  "model": "claude-opus-4-1",  // optional
  "messages": [
    {"role": "user", "content": "안녕하세요"}
  ]
}
```

**예시:**
```bash
# 기본 모델 사용
curl -X POST http://localhost:1234/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"user","content":"안녕하세요"}]}'

# Opus 모델 사용
curl -X POST http://localhost:1234/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{"model":"claude-opus-4-1","messages":[{"role":"user","content":"안녕하세요"}]}'
```

### GET /v1/models
사용 가능한 모델 목록을 반환합니다.

### GET /health
서버 상태를 확인합니다.

## OpenAI SDK 사용 예시

```javascript
const OpenAI = require('openai');

const openai = new OpenAI({
  apiKey: 'dummy-key',
  baseURL: 'http://localhost:1234/v1'
});

async function test() {
  // Sonnet 모델 사용
  const response = await openai.chat.completions.create({
    model: 'claude-sonnet-4',
    messages: [
      { role: 'user', content: '안녕하세요' }
    ]
  });
  
  console.log(response.choices[0].message.content);
  
  // Opus 모델 사용
  const opusResponse = await openai.chat.completions.create({
    model: 'claude-opus-4-1',
    messages: [
      { role: 'user', content: '복잡한 코딩 문제를 도와주세요' }
    ]
  });
  
  console.log(opusResponse.choices[0].message.content);
}

test();
```

## 환경 변수

- `PORT`: 서버 포트 (기본값: 1234)