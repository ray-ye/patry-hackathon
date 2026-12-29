# API contract — freeze before coding, change only if both humans agree

POST /api/<thing>
Request:  { "input": "string" }
Response: { "result": "string", "check": "string", "ok": true }
Error:    { "error": "what was wrong with the input" }

Mock example: examples/response.json — frontend builds against this
until the backend is live. An agent that needs a change outside its
lane stops and asks; it does not change this file itself.
