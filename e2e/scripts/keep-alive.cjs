// Preloaded (NODE_OPTIONS) into the E2E `next dev` servers. Node closes a connection idle for 5 s (plus a 1 s buffer),
// while Playwright's request contexts keep theirs for reuse with no timeout of their own: a request sent on one just as
// the server closes it fails with ECONNRESET. Idle connections outlive every test here (60 s timeout, contexts per test)
// instead; `next dev` has no --keepAliveTimeout.
const http = require('node:http')

const createServer = http.createServer
http.createServer = (...args) => Object.assign(createServer(...args), { keepAliveTimeout: 120_000 })
