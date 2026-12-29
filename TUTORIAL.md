# FlowX + MCP: kumpletong tutorial (Taglish)

Ano ito: AI (Claude, Cursor, atbp.) na nagko-control ng FlowX: layers, effects, keyframes, animations, at nakakakita ng resulta gamit ang `capture_frame`.

STATUS (honest): hindi pa na-build o na-run ang kahit alin dito. Na-test lang ang MCP protocol layer (`npm test`). Asahan ang ilang compile fix sa Kotlin.

```
AI client --HTTPS /mcp--> Cloudflare Worker --> Durable Object <--WebSocket /bridge-- FlowX app (phone)
```
Ang phone ang kumokonekta palabas, kaya walang port forwarding.

## Laman
- `FlowX.zip`: buong project, may patch na (FlowBridge.kt, INTERNET permission, OkHttp, hooks sa EditorActivity).
- `Server.zip`: Cloudflare Worker (folder `Server/`).

## Kailangan
- Libreng Cloudflare account (https://dash.cloudflare.com/sign-up)
- Node.js 18+ sa PC (https://nodejs.org)
- Para sa APK: GitHub account (pinakamadali, may CI na ang project) O Android Studio / JDK 17 + Android SDK 34 + Gradle 8.7

## Part 1: I-deploy ang Server
1. I-unzip ang `Server.zip`, buksan ang terminal sa loob ng `Server/`.
2. `npm install`
3. `npm test`  -> dapat lumabas: `ok: 25 tools, protocol checks passed`
4. Gumawa ng token (itago mo, parang password):
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
5. `npx wrangler login` (magbubukas ng browser, Allow)
6. `npx wrangler secret put FLOWX_TOKEN` -> i-paste ang token
7. `npx wrangler deploy`
   Lalabas ang URL: `https://flowx-mcp.<subdomain>.workers.dev`
   Kung tanungin ka tungkol sa workers.dev subdomain, pumili ng pangalan.
8. Test sa browser: dapat "flowx-mcp is running".
9. Test ng MCP (palitan ang URL at TOKEN):
   ```
   curl -X POST https://flowx-mcp.<subdomain>.workers.dev/mcp -H "Authorization: Bearer TOKEN" -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
   ```
   Dapat may listahan ng tools. Kung 401, mali ang token.

## Part 2: I-build ang FlowX APK
Opsyon A, GitHub Actions (walang kailangang i-install):
1. Gumawa ng bagong repo sa GitHub, i-upload ang laman ng `FlowX.zip` (dapat nasa root ang `settings.gradle.kts`).
2. Pumunta sa tab Actions -> "Build APKs" -> Run workflow (o mag-push lang).
3. Kapag green, i-download ang artifact `flowx-compat32` (APK).
4. Kapag red: buksan ang failed step at ipakita sa akin ang error, aayusin ko. Normal ito sa unang build.

Opsyon B, sa PC: `gradle wrapper --gradle-version 8.7` (isang beses), tapos `gradle :app:assembleCompat32Release`. APK: `app/build/outputs/apk/compat32/release/`.

I-install ang APK sa phone (payagan ang "install unknown apps").

## Part 3: Ikonekta ang phone
1. Buksan ang FlowX. Sa Home screen (Your Projects), pindutin ang **MCP** button sa taas, sa tabi ng grid/list at gear.
2. Ilagay ang Worker URL at ang parehong token. I-tick ang "Enable remote control". Save.
3. Kulay ng MCP button: berde = connected, kahel = connecting/reconnecting, abo = off. Pindutin ulit para makita ang Status.
4. Buksan ang isang project (editor). Dito lang gumagana ang mga tool; sa Home, "editor is not open" ang sagot.
Mananatiling konektado habang buhay ang app; dapat nasa foreground ang editor para sa `capture_frame`.

## Part 4: Ikonekta ang AI client
Endpoint: `https://flowx-mcp.<subdomain>.workers.dev/mcp`

- Claude.ai (Settings -> Connectors -> Add custom connector): URL = `https://flowx-mcp.<subdomain>.workers.dev/mcp/<TOKEN>`. Nasa URL ang token, kaya huwag ibahagi.
- Claude Code: `claude mcp add --transport http flowx https://flowx-mcp.<subdomain>.workers.dev/mcp --header "Authorization: Bearer TOKEN"`
- Claude Desktop: `npx mcp-remote https://flowx-mcp.<subdomain>.workers.dev/mcp --header "Authorization: Bearer TOKEN"` (ilagay sa config bilang command).
- Subukan muna: `npx @modelcontextprotocol/inspector`

## Part 5: Mga halimbawang utos sa AI
- "Kunin ang state ng project at ilista ang layers."
- "Maglagay ng text layer na 'HELLO', puti, tapos i-animate ang opacity 0 -> 100 sa unang 500 ms."
- "Hanapin ang effects na may 'glow', ipakita ang parameters, i-apply sa layer 'Text 1', tapos i-capture ang frame sa 1000 ms."
- "I-animate ang x ng 'Shape 1' mula -400 hanggang 400 sa loob ng 2 segundo gamit ang Back Out."
- "I-undo ang huling edit."

Convention: x,y ay pixels mula sa gitna (+y pababa), scale at opacity ay percent, rot ay degrees, keyframe time ay layer-local ms.

## Troubleshooting
- 401 Unauthorized: hindi magkapareho ang token sa Worker at sa app/client.
- "The FlowX app is not connected": buksan ang isang project sa editor, at i-check ang Enable remote control at ang kulay/Status ng MCP button sa Home.
- Status `reconnecting`: mali ang URL, walang internet, o mali ang token. Tingnan ang `npx wrangler tail` sa PC.
- "did not answer within ... ms": nasa background ang app o nakasara ang editor.
- `capture_frame` timeout: dapat nasa foreground ang editor at may layer ang project.
- Unknown command: lumang APK ang naka-install; mag-update.

## Mga limitasyon
Walang media layers, audio, o export. Hindi mabubuksan ng remote ang project (dapat ikaw ang magbukas). Isang phone lang sa isang pagkakataon. Dapat i-verify sa phone: direksyon ng rotation at +y, at ang capture_frame.
