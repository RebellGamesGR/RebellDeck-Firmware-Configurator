// A1 — the obs-websocket v5 client and the bridge service around it, driven
// against a local server that speaks the same wire protocol OBS 33.0.3 /
// obs-websocket 5.7.6 does: Hello with salt+challenge, Identify with the
// challenge response, Identified, op 6 requests answered by op 7 with the same
// integer id, op 5 events, and close code 4009 for a refused password.
//
// The protocol facts this fake encodes (op numbers, integer ids echoed as
// integers, 4009 on bad auth) were observed on the real OBS in docs/PLUGIN-PARITY.md's
// session note; the live proof against the real server is separate from this suite.

const assert = require('node:assert')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createRequire } = require('node:module')
const { pathToFileURL } = require('node:url')

const ROOT = path.resolve(__dirname, '..')
const APP = path.join(ROOT, 'configurator')
const requireFromConfigurator = createRequire(path.join(APP, 'package.json'))
const { WebSocketServer } = requireFromConfigurator('ws')

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('base64')

async function load() {
  const esbuild = requireFromConfigurator('esbuild')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebelldeck-obs-client-'))
  const entry = path.join(dir, 'entry.ts')
  fs.writeFileSync(
    entry,
    [
      `export * from ${JSON.stringify(path.join(APP, 'src/main/obs-client.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/main/obs-service.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/main/obs-feedback.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/main/obs-auth.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/shared/obs-ws-protocol.ts'))}`,
      `export * from ${JSON.stringify(path.join(APP, 'src/shared/obs-transport.ts'))}`,
    ].join('\n'),
  )
  const outfile = path.join(dir, 'bundle.cjs')
  await esbuild.build({ entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', outfile, logLevel: 'silent' })
  return require(outfile)
}

const until = async (predicate, message, timeoutMs = 5000) => {
  const started = Date.now()
  for (;;) {
    const value = await predicate()
    if (value) return value
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting: ${message}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

/** A minimal obs-websocket v5 server with the same handshake and op codes as OBS 5.7.6. */
class FakeObs {
  constructor(options = {}) {
    this.password = options.password === undefined ? 's3cret' : options.password
    this.requestedPort = options.port ?? 0
    this.scenes = options.scenes ?? [
      { sceneIndex: 0, sceneName: 'Starting', sceneUuid: 'u-0' },
      { sceneIndex: 1, sceneName: 'Game', sceneUuid: 'u-1' },
    ]
    this.programScene = options.programScene ?? 'Game'
    this.sceneItems = options.sceneItems ?? 2
    this.inputs = options.inputs ?? [
      { inputName: 'Music', inputKind: 'ffmpeg_source', inputUuid: 'uuid-music' },
      { inputName: 'Mic', inputKind: 'wasapi_input_capture', inputUuid: 'uuid-mic' },
      { inputName: 'alerts', inputKind: 'browser_source', inputUuid: 'uuid-alerts' },
    ]
    this.availableRequests =
      options.availableRequests ??
      JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/obs-5.7.6-available-requests.json'), 'utf8'))
    this.mutes = {}
    this.silent = new Set()
    this.delays = new Map()
    this.connections = 0
    this.identifyCount = 0
    this.authFailures = 0
    this.received = []
    this.requests = []
    this.lastIdentify = null
    this.sockets = []
  }

  async start() {
    this.wss = new WebSocketServer({ host: '127.0.0.1', port: this.requestedPort })
    await new Promise((resolve, reject) => {
      this.wss.once('listening', resolve)
      this.wss.once('error', reject)
    })
    this.port = this.wss.address().port
    this.wss.on('connection', (socket) => this.onConnection(socket))
    return this
  }

  onConnection(socket) {
    this.connections += 1
    this.sockets.push(socket)
    const salt = crypto.randomBytes(16).toString('base64')
    const challenge = crypto.randomBytes(16).toString('base64')
    const hello = {
      op: 0,
      d: { obsWebSocketVersion: '5.7.6', obsStudioVersion: '33.0.3', rpcVersion: 1 },
    }
    if (this.password !== null) hello.d.authentication = { challenge, salt }
    socket.send(JSON.stringify(hello))

    socket.on('message', (raw) => {
      let msg
      try {
        msg = JSON.parse(raw.toString())
      } catch {
        return
      }
      this.received.push(msg)
      if (msg.op === 1) {
        this.identifyCount += 1
        this.lastIdentify = msg.d
        if (this.password !== null) {
          const expected = sha256(sha256(this.password + salt) + challenge)
          if (msg.d.authentication !== expected) {
            this.authFailures += 1
            socket.close(4009, 'Authentication failed.')
            return
          }
        }
        socket.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }))
        return
      }
      if (msg.op === 6) {
        this.requests.push(msg.d)
        this.answer(socket, msg.d)
      }
    })
  }

  answer(socket, { requestType, requestId, requestData }) {
    if (this.silent.has(requestType)) return
    const send = () => {
      if (socket.readyState !== socket.OPEN) return
      const ok = (responseData) =>
        socket.send(JSON.stringify({ op: 7, d: { requestType, requestId, requestStatus: { result: true, code: 100 }, responseData } }))
      const fail = (code, comment) =>
        socket.send(JSON.stringify({ op: 7, d: { requestType, requestId, requestStatus: { result: false, code, comment } } }))

      switch (requestType) {
        case 'GetVersion':
          return ok({
            obsVersion: '33.0.3',
            obsWebSocketVersion: '5.7.6',
            rpcVersion: 1,
            availableRequests: this.availableRequests,
            platform: 'windows',
            platformDescription: 'Windows 11 (10.0.26100)',
            supportedImageFormats: ['png', 'jpg'],
          })
        case 'GetSceneList':
          return ok({
            currentProgramSceneName: this.programScene,
            currentPreviewSceneName: null,
            scenes: this.scenes,
          })
        case 'GetInputList':
          return ok({ inputs: this.inputs })
        case 'GetSceneItemList':
          return ok({ sceneItems: Array.from({ length: this.sceneItems }, (_, i) => ({ sceneItemId: i + 1 })) })
        case 'GetInputMute':
          return ok({ inputMuted: Boolean(this.mutes[requestData?.inputName]) })
        case 'GetCurrentProgramScene':
          return ok({ currentProgramSceneName: this.programScene, sceneName: this.programScene })
        default:
          return fail(204, 'Your request type is not valid.')
      }
    }
    const delay = this.delays.get(requestType) ?? 0
    if (delay > 0) setTimeout(send, delay)
    else send()
  }

  broadcast(op, d) {
    for (const socket of this.sockets) {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify({ op, d }))
    }
  }

  sendEvent(eventType, eventData = {}) {
    this.broadcast(5, { eventType, eventIntent: 4, eventData })
  }

  dropClients() {
    for (const socket of this.sockets) socket.terminate()
    this.sockets = []
  }

  async stop() {
    for (const socket of this.sockets) socket.terminate()
    this.sockets = []
    if (!this.wss) return
    await new Promise((resolve) => this.wss.close(resolve))
    this.wss = null
  }
}

function configText(port, password = 's3cret', extra = {}) {
  return JSON.stringify({
    alerts_enabled: true,
    auth_required: true,
    first_load: false,
    server_enabled: true,
    server_password: password,
    server_port: port,
    ...extra,
  })
}

function makeService(T, options = {}) {
  const port = options.port
  const text = options.text ?? configText(port, options.password ?? 's3cret')
  return new T.ObsService({
    platform: 'win32',
    env: { APPDATA: 'C:/obs-test' },
    home: 'C:/obs-test',
    readTextFile: () => text,
    pathExists: () => false,
    retryInitialMs: options.retryInitialMs ?? 60,
    retryMaxMs: options.retryMaxMs ?? 120,
    connectTimeoutMs: 2000,
    requestTimeoutMs: 1000,
    snapshotRetryDelaysMs: [0, 20, 40],
    structureRefreshDebounceMs: 20,
    ...options.serviceOptions,
  })
}

async function main() {
  const T = await load()

  // ---- Protocol units ---------------------------------------------------------------

  // challenge response: base64(sha256(base64(sha256(password+salt))+challenge))
  const salt = 'TO2qoE6MQHXwX0DCYU0FDN1jyjbcxbM8veeGDRvPAyk='
  const challenge = '29j57A5WMgdpIC9YI0m7AuDDZ6N49a5o54ktMcPxatQ='
  const expectedAuth = sha256(sha256('jx0qhs3Qqu0Hv6n9' + salt) + challenge)
  assert.strictEqual(T.computeObsAuth('jx0qhs3Qqu0Hv6n9', salt, challenge), expectedAuth, 'the auth string matches the documented formula')

  assert.deepStrictEqual(
    { Hello: T.OBS_OP.Hello, Identify: T.OBS_OP.Identify, Identified: T.OBS_OP.Identified, Reidentify: T.OBS_OP.Reidentify, Event: T.OBS_OP.Event, Request: T.OBS_OP.Request, RequestResponse: T.OBS_OP.RequestResponse },
    { Hello: 0, Identify: 1, Identified: 2, Reidentify: 3, Event: 5, Request: 6, RequestResponse: 7 },
    'op codes as observed on the live server: Event 5, Request 6, RequestResponse 7',
  )
  assert.strictEqual(T.DEFAULT_EVENT_SUBSCRIPTIONS, 2047, 'subscribe to everything except the high-volume events')

  const identify = T.buildIdentify({ authentication: 'abc', eventSubscriptions: 2047 })
  assert.strictEqual(identify.op, 1)
  assert.strictEqual(identify.d.rpcVersion, 1)
  assert.strictEqual(identify.d.authentication, 'abc')
  assert.strictEqual(T.buildIdentify({ authentication: null }).d.authentication, undefined, 'no auth field when OBS does not ask for one')
  assert.throws(() => T.buildRequest('GetVersion', 1.5), /integer/, 'request ids must be integers')
  const parsed = T.parseRequestResponse({ requestType: 'GetVersion', requestId: 7, requestStatus: { result: true, code: 100 } })
  assert.strictEqual(parsed.requestId, 7, 'an integer id stays a number')
  assert.strictEqual(parsed.result, true)
  assert.strictEqual(T.parseRequestResponse({ requestId: '12', requestType: 'x' }).requestId, 12, 'a numeric string is normalised to a number')
  assert.deepStrictEqual(T.describeCloseCode(4009, 'Authentication failed.').reason, 'auth-failed', '4009 is the auth failure code')

  // ---- Client against the fake server ------------------------------------------------

  const server = await new FakeObs().start()
  const client = new T.ObsWebSocketClient({ requestTimeoutMs: 300, connectTimeoutMs: 2000 })

  try {
    const session = await client.connect({ url: `ws://127.0.0.1:${server.port}`, password: 's3cret' })
    assert.strictEqual(session.obsStudioVersion, '33.0.3')
    assert.strictEqual(session.obsWebSocketVersion, '5.7.6')
    assert.strictEqual(session.rpcVersion, 1)
    assert.strictEqual(session.negotiatedRpcVersion, 1)
    assert.strictEqual(session.authUsed, true)

    assert.strictEqual(server.identifyCount, 1)
    assert.strictEqual(server.lastIdentify.rpcVersion, 1, 'Identify carries rpcVersion 1')
    assert.strictEqual(server.lastIdentify.eventSubscriptions, 2047, 'Identify subscribes to the event set')
    assert.ok(typeof server.lastIdentify.authentication === 'string' && server.lastIdentify.authentication.length > 0, 'Identify carries the challenge response')

    // Concurrent integer-id requests, answered out of order
    server.delays.set('GetSceneList', 60)
    const [version, scenes, inputs] = await Promise.all([
      client.request('GetVersion'),
      client.request('GetSceneList'),
      client.request('GetInputList'),
    ])
    assert.strictEqual(version.ok, true)
    assert.strictEqual(version.data.obsVersion, '33.0.3')
    assert.strictEqual(scenes.data.scenes.length, 2)
    assert.strictEqual(inputs.data.inputs.length, 3)

    assert.deepStrictEqual(server.requests.map((r) => r.requestId), [1, 2, 3], 'op 6 requests carry integer ids 1, 2, 3')
    assert.ok(server.requests.every((r) => Number.isInteger(r.requestId)), 'every request id on the wire is an integer')
    assert.deepStrictEqual([version.requestId, inputs.requestId, scenes.requestId], [1, 3, 2], 'each response resolved by its own id, not by arrival order')
    let stats = client.getStats()
    assert.strictEqual(stats.responsesMatched, 3)
    assert.strictEqual(stats.responsesUnmatched, 0)
    assert.strictEqual(stats.numericIdsEchoed, 3, 'OBS echoed the ids as numbers')
    assert.strictEqual(stats.stringIdsEchoed, 0)

    // An OBS-level refusal resolves ok:false rather than throwing
    const invalid = await client.request('DescribeRequest')
    assert.strictEqual(invalid.ok, false)
    assert.strictEqual(invalid.code, 204)
    assert.match(invalid.comment, /not valid/i)

    // A response with an unknown id is counted unmatched and resolves nothing
    server.broadcast(7, { requestType: 'GetVersion', requestId: 987654, requestStatus: { result: true, code: 100 }, responseData: {} })
    await until(() => client.getStats().responsesUnmatched === 1, 'the stray response is counted unmatched')
    stats = client.getStats()
    assert.strictEqual(stats.responsesMatched, 4, 'the valid-instance request was the only one matched; the stray id matched nothing')

    // Events arrive on the subscription
    let seenEvent = null
    client.on('event', (event) => { seenEvent = event })
    server.sendEvent('CurrentProgramSceneChanged', { sceneName: 'Starting', sceneUuid: 'u-0' })
    await until(() => client.getStats().eventsTotal === 1, 'the event is counted')
    assert.strictEqual(seenEvent.eventType, 'CurrentProgramSceneChanged')
    assert.strictEqual(seenEvent.eventData.sceneName, 'Starting')
    assert.strictEqual(client.getStats().eventsByType.CurrentProgramSceneChanged, 1)
    assert.strictEqual(client.getStats().lastEvent.type, 'CurrentProgramSceneChanged')

    // A request that is never answered times out
    server.silent.add('GetStats')
    await assert.rejects(client.request('GetStats'), (error) => error.code === 'timeout', 'a silent request times out')
    server.silent.delete('GetStats')

    // Disconnecting rejects anything still in flight and refuses new requests
    server.delays.set('GetVersion', 500)
    const versionRequestsBefore = server.requests.filter((r) => r.requestType === 'GetVersion').length
    const inFlight = client.request('GetVersion').then(() => 'resolved', (error) => error)
    await until(() => server.requests.filter((r) => r.requestType === 'GetVersion').length === versionRequestsBefore + 1, 'the slow request is on the wire')
    server.dropClients()
    const lost = await inFlight
    assert.ok(lost instanceof Error && lost.code === 'disconnected', 'in-flight requests are rejected when the link drops')
    await assert.rejects(client.request('GetVersion'), (error) => error.code === 'not-connected', 'a request while disconnected is refused locally')
    server.delays.delete('GetVersion')

    // The id counter survives the drop: ids never repeat
    const nextBefore = client.getStats().nextRequestId
    assert.ok(nextBefore > 5, 'ids advanced past the first session')
    await client.connect({ url: `ws://127.0.0.1:${server.port}`, password: 's3cret' })
    const after = await client.request('GetVersion')
    assert.strictEqual(after.requestId, nextBefore, 'the first request of the new session continues the id sequence')
    assert.strictEqual(client.getStats().sessions, 2)
    assert.ok(after.ok)
    client.disconnect()

    // Wrong password: rejected with auth-failed, code 4009
    const bad = new T.ObsWebSocketClient({ requestTimeoutMs: 300, connectTimeoutMs: 2000 })
    await assert.rejects(bad.connect({ url: `ws://127.0.0.1:${server.port}`, password: 'wrong' }), (error) => {
      assert.strictEqual(error.failure.reason, 'auth-failed')
      assert.strictEqual(error.failure.code, 4009)
      assert.match(error.failure.detail, /4009/)
      return true
    }, 'a wrong password is classified as an auth failure')
    assert.strictEqual(server.authFailures, 1)
    bad.disconnect()
  } finally {
    client.disconnect()
  }

  // No server listening at all: obs-not-running
  {
    const closedPort = server.port
    await server.stop()
    const lone = new T.ObsWebSocketClient({ requestTimeoutMs: 300, connectTimeoutMs: 1500 })
    await assert.rejects(lone.connect({ url: `ws://127.0.0.1:${closedPort}`, password: 's3cret' }), (error) => {
      assert.strictEqual(error.failure.reason, 'obs-not-running')
      return true
    }, 'a refused socket is classified as OBS not running')
  }

  // ---- Service: discovery + snapshot + reconnect -----------------------------------------

  const live = await new FakeObs().start()
  const service = makeService(T, { port: live.port })
  const published = []
  service.onStatus((snapshot) => published.push(snapshot))
  try {
    service.start()
    const snapshot = await until(() => {
      const current = service.getSnapshot()
      return current.connection.phase === 'connected' && current.obs ? current : null
    }, 'the service connects and reads the snapshot')

    assert.strictEqual(snapshot.discovery.state, 'ok')
    assert.strictEqual(snapshot.discovery.port, live.port)
    assert.strictEqual(snapshot.discovery.passwordAvailable, true)
    assert.strictEqual(snapshot.obs.version, '33.0.3')
    assert.strictEqual(snapshot.obs.webSocketVersion, '5.7.6')
    assert.strictEqual(snapshot.obs.rpcVersion, 1)
    assert.strictEqual(snapshot.obs.availableRequests.length, 151, 'the available-request list comes back whole')
    assert.strictEqual(snapshot.scenes.count, 2)
    assert.deepStrictEqual(snapshot.scenes.names, ['Starting', 'Game'])
    assert.strictEqual(snapshot.scenes.programScene, 'Game')
    assert.strictEqual(snapshot.scenes.programSceneItems, 2)
    assert.strictEqual(snapshot.sources.count, 3)
    assert.strictEqual(snapshot.sources.items[0].name, 'Music')
    assert.strictEqual(snapshot.sources.items[0].uuid, 'uuid-music', 'the source UUID travels with the name, for the obs-midi-mg profile')
    assert.strictEqual(snapshot.scenes.uuids.Game, 'u-1', 'the scene UUID travels with the name')
    assert.strictEqual(snapshot.stale, false)
    assert.ok(snapshot.requests.numericIdsEchoed >= 4, 'the requests were all matched by integer id')
    assert.ok(snapshot.requests.nextId >= 5)
    assert.ok(published.length > 0, 'status changes are published to listeners')

    // A program scene change event updates the snapshot
    live.sendEvent('CurrentProgramSceneChanged', { sceneName: 'Starting', sceneUuid: 'u-0' })
    await until(() => service.getSnapshot().scenes.programScene === 'Starting', 'CurrentProgramSceneChanged moves the program scene')
    assert.strictEqual(service.getSnapshot().events.total, 1)
    assert.strictEqual(service.getSnapshot().events.counts.CurrentProgramSceneChanged, 1)

    // Reconnect without losing state: drop the socket, keep what was read (stale), then refresh
    const idsBefore = service.getSnapshot().requests.nextId
    live.dropClients()
    const dropped = await until(() => {
      const current = service.getSnapshot()
      return current.connection.phase === 'reconnecting' && current.stale ? current : null
    }, 'the drop is reported as reconnecting and the snapshot is marked stale')
    assert.strictEqual(dropped.obs.version, '33.0.3', 'the last known OBS data is still there while reconnecting')
    assert.strictEqual(dropped.scenes.count, 2)
    assert.strictEqual(dropped.events.total, 1, 'event counters survive the drop')

    const back = await until(() => {
      const current = service.getSnapshot()
      return current.connection.phase === 'connected' && current.stale === false && current.connection.sessions === 2 ? current : null
    }, 'the service reconnects on its own')
    assert.strictEqual(back.connection.sessions, 2)
    assert.ok(back.requests.nextId > idsBefore, 'request ids continued across the reconnect')
    assert.strictEqual(back.events.total, 1, 'event counters were not reset by the reconnect')

    // OBS restarts: it goes away entirely (ECONNREFUSED), then comes back with a different scene
    const port = live.port
    await live.stop()
    const gone = await until(() => {
      const current = service.getSnapshot()
      return current.connection.reason === 'obs-not-running' ? current : null
    }, 'a stopped OBS is reported as not running')
    assert.strictEqual(gone.stale, true, 'the last session is still shown, flagged stale')
    assert.ok(gone.connection.guidance && /Start OBS/i.test(gone.connection.guidance.steps.join(' ')), 'and the panel is told how to bring OBS back')
    assert.ok(gone.obs && gone.obs.version === '33.0.3', 'the stale snapshot still carries the version')

    const second = await new FakeObs({
      port,
      scenes: [
        { sceneIndex: 0, sceneName: 'Starting', sceneUuid: 'u-0' },
        { sceneIndex: 1, sceneName: 'Game', sceneUuid: 'u-1' },
        { sceneIndex: 2, sceneName: 'Lobby', sceneUuid: 'u-2' },
      ],
      inputs: [
        { inputName: 'Music', inputKind: 'ffmpeg_source', inputUuid: 'uuid-music' },
        { inputName: 'Mic', inputKind: 'wasapi_input_capture', inputUuid: 'uuid-mic' },
        { inputName: 'alerts', inputKind: 'browser_source', inputUuid: 'uuid-alerts' },
        { inputName: 'Chat', inputKind: 'browser_source', inputUuid: 'uuid-chat' },
      ],
    }).start()
    try {
      const returned = await until(() => {
        const current = service.getSnapshot()
        return current.connection.phase === 'connected' && current.scenes.count === 3 && current.stale === false ? current : null
      }, 'the service reconnects to the restarted OBS and re-reads it', 8000)
      assert.strictEqual(returned.stale, false)
      assert.strictEqual(returned.sources.count, 4, 'the refreshed snapshot is the new OBS, not the stale one')
      assert.strictEqual(returned.connection.sessions, 3)
      assert.ok(returned.requests.nextId > idsBefore)
    } finally {
      await second.stop()
    }
  } finally {
    service.stop()
  }

  // ---- Service: a disabled WebSocket server shows steps and never connects --------------

  {
    const disabledService = makeService(T, {
      port: 4455,
      text: configText(4455, 's3cret', { server_enabled: false }),
    })
    try {
      disabledService.start()
      const snapshot = await until(() => {
        const current = disabledService.getSnapshot()
        return current.connection.phase === 'unavailable' ? current : null
      }, 'a disabled server becomes unavailable')
      assert.strictEqual(snapshot.connection.reason, 'server-disabled')
      assert.ok(snapshot.connection.guidance, 'the diagnostics panel gets the steps')
      assert.match(snapshot.connection.guidance.title, /switched off/i)
      assert.match(snapshot.connection.guidance.steps.join(' '), /Tools .* WebSocket Server Settings/)
      assert.strictEqual(snapshot.obs, null, 'nothing was read from OBS')
      assert.strictEqual(snapshot.stale, false, 'nothing stale to show when there was never a session')
    } finally {
      disabledService.stop()
    }
  }

  // ---- Service: a wrong password in OBS's file is reported, not hidden ------------------

  {
    const wrongPw = await new FakeObs({ password: 'what-obs-actually-has' }).start()
    const authService = makeService(T, { port: wrongPw.port, password: 'stale-file-password' })
    try {
      authService.start()
      const snapshot = await until(() => {
        const current = authService.getSnapshot()
        return current.connection.reason === 'auth-failed' ? current : null
      }, 'an auth failure is reported')
      assert.strictEqual(snapshot.connection.phase, 'reconnecting')
      assert.ok(snapshot.connection.guidance && /refused the password/i.test(snapshot.connection.guidance.title))
      assert.ok(wrongPw.authFailures >= 1)
    } finally {
      authService.stop()
      await wrongPw.stop()
    }
  }

  // ---- A3: feedback from OBS events through the live service -----------------------------
  {
    const live = await new FakeObs().start()
    const svc = makeService(T, { port: live.port })
    const events = []
    const notes = []
    const feedback = new T.ObsFeedback({
      send: (requestType, requestData) => svc.send(requestType, requestData),
      emitNote: (note) => notes.push(note),
    })
    feedback.setOwner(true)
    feedback.setMapping({
      bindings: [
        { control: 'button.0', action: 'sources.mute', target: { name: 'Music' } },
        { control: 'key.0', action: 'scenes.switch', target: { name: 'Starting' } },
        { control: 'key.1', action: 'scenes.switch', target: { name: 'Game' } },
      ],
    })
    svc.onEvent((event) => { events.push(event.eventType); feedback.onEvent(event) })
    let was = false
    svc.onStatus((snapshot) => {
      if (snapshot.connection.phase === 'connected' && !was) { was = true; void feedback.onConnected() }
      else if (snapshot.connection.phase !== 'connected' && was) { was = false; feedback.onDisconnected() }
    })
    try {
      svc.start()
      await until(() => notes.length === 3, 'the initial state is painted on connect')
      const initial = Object.fromEntries(notes.map((note) => [note.control, note.velocity]))
      assert.deepStrictEqual(initial, { 'button.0': 0, 'key.0': 0, 'key.1': 127 }, 'Music unmuted, program scene Game: Game\'s key is the only one lit')
      assert.ok(live.requests.some((r) => r.requestType === 'GetInputMute' && r.requestData?.inputName === 'Music'), 'the initial mute state was read with GetInputMute')

      live.mutes.Music = true
      live.sendEvent('InputMuteStateChanged', { inputName: 'Music', inputMuted: true })
      await until(() => notes.some((note) => note.control === 'button.0' && note.velocity === 127), 'InputMuteStateChanged lights the button lamp')

      live.programScene = 'Starting'
      live.sendEvent('CurrentProgramSceneChanged', { sceneName: 'Starting', sceneUuid: 'u-0' })
      await until(() => {
        const last = notes.slice(-2)
        return last.some((note) => note.control === 'key.0' && note.velocity === 127) && last.some((note) => note.control === 'key.1' && note.velocity === 0)
      }, 'the program change moves the lit key in one comparison')

      const notesBeforeVolume = notes.length
      live.sendEvent('InputVolumeChanged', { inputName: 'Music', inputVolumeDb: -12 })
      await until(() => feedback.getStatus().volumeEvents === 1, 'volume events are observed')
      assert.strictEqual(notes.length, notesBeforeVolume, 'a volume event sends nothing to the deck')
      assert.ok(events.includes('InputMuteStateChanged') && events.includes('CurrentProgramSceneChanged'), 'the service forwards every subscribed event to its listeners')

      const status = feedback.getStatus()
      assert.strictEqual(status.owner, true)
      assert.strictEqual(status.controlled, 3)
      assert.strictEqual(status.programScene, 'Starting')
      assert.deepStrictEqual(status.muted, { Music: true })
    } finally {
      svc.stop()
      await live.stop()
    }
  }

  console.log('OBS-CLIENT TEST: PASS')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
