# OpenTony LAN Client for Android Studio

Este documento define como criar um app Android nativo para descobrir instancias do `OpenTony Web` na rede local, conectar nelas e usá-las com uma interface estilo terminal/chat.

O lado servidor já foi preparado no `OpenTony Web` com:

- endpoint HTTP: `GET /api/discovery`
- discovery UDP broadcast: porta `41650` por padrão
- transporte principal: `Socket.IO`

---

## Objetivo

Criar um app Android em **Kotlin + Jetpack Compose** que:

1. descubra instancias OpenTony na LAN
2. liste as instancias encontradas
3. conecte via `Socket.IO`
4. renderize as mensagens em uma UI tipo terminal bonito
5. permita enviar prompts, reiniciar a sessao e interromper geracao

---

## Como subir o servidor

No desktop que vai hospedar o OpenTony:

```bash
OPENTONY_WEB_HOST=0.0.0.0 \
OPENTONY_WEB_PORT=3000 \
OPENTONY_DISCOVERY_ENABLED=1 \
OPENTONY_DISCOVERY_PORT=41650 \
bun run web
```

Se quiser dar um nome amigavel para aparecer no Android:

```bash
OPENTONY_DISCOVERY_NAME="OpenTony do Gustavo" bun run web
```

---

## Protocolo de descoberta LAN

### UDP broadcast

O app Android deve enviar um pacote UDP broadcast para:

- porta: `41650`
- payload texto: `OPENTONY_DISCOVER_V1`

Tambem pode enviar JSON:

```json
{"type":"opentony_discover","protocolVersion":1}
```

Cada instancia OpenTony vai responder com um JSON semelhante a este:

```json
{
  "type": "opentony_discovery",
  "protocolVersion": 1,
  "instanceId": "4e9d4bb7-6e4e-4f08-98cb-11a9cf9a2f0b",
  "instanceName": "OpenTony do Gustavo",
  "hostname": "desktop-gustavo",
  "cwd": "/home/gustavo/Documentos/Tony",
  "host": "0.0.0.0",
  "port": 3000,
  "webUrls": [
    "http://192.168.0.14:3000"
  ],
  "apiBaseUrl": "http://192.168.0.14:3000",
  "discoveryPort": 41650,
  "transport": {
    "kind": "socket.io",
    "path": "/socket.io"
  },
  "events": {
    "start": "start",
    "stop": "stop",
    "restart": "restart",
    "userMessage": "message",
    "serverMessage": "message",
    "exit": "exit"
  },
  "capabilities": {
    "chat": true,
    "obsidian": true,
    "modelProviders": true
  }
}
```

### HTTP fallback

Se voce ja souber o IP do host, tambem pode validar a instancia em:

```text
GET http://<ip>:3000/api/discovery
```

---

## Fluxo do app Android

### Tela 1: Discovery

- botao `Buscar OpenTonys`
- scanner UDP por 1.5 a 2 segundos
- lista de cards com:
  - `instanceName`
  - `hostname`
  - `apiBaseUrl`
  - `cwd`
  - badge `Obsidian` se `capabilities.obsidian == true`

### Tela 2: Terminal

- tema escuro
- fonte monospace
- baloes ou linhas estilo terminal
- input fixo no rodape
- botoes:
  - `Conectar`
  - `Reiniciar`
  - `Parar`
  - `Limpar tela`

---

## Arquitetura sugerida

Use esta estrutura:

```text
app/
  data/
    discovery/LanDiscovery.kt
    network/OpenTonySocketClient.kt
    model/OpenTonyDiscovery.kt
    model/OpenTonyMessage.kt
  ui/
    discovery/DiscoveryScreen.kt
    terminal/TerminalScreen.kt
  viewmodel/
    DiscoveryViewModel.kt
    TerminalViewModel.kt
```

---

## Eventos Socket.IO

Conectar em:

```text
http://<ip>:3000
```

Path padrao do Socket.IO:

```text
/socket.io
```

### Eventos enviados pelo app

- `start`
- `restart`
- `stop`
- `message`

### Payload para enviar prompt

Pode enviar string simples:

```json
"crie um componente react para login"
```

Ou objeto:

```json
{
  "content": "crie um componente react para login"
}
```

### Eventos recebidos do servidor

Escute:

- `message`
- `exit`

### Tipos de mensagem mais importantes

No evento `message`, o campo `type` pode vir como:

- `status`
- `assistant_state`
- `assistant_done`
- `assistant`
- `error`
- `tool_progress`
- `system`
- `obsidian_list`
- `obsidian_open`
- `obsidian_graph`
- `obsidian_saved`
- `obsidian_settings`
- `obsidian_context_suggestions`

Para a primeira versao do app, o essencial e suportar bem:

- `assistant`
- `assistant_state`
- `assistant_done`
- `system`
- `error`
- `status`

---

## Regras de renderizacao da UI

### `assistant`

- mostrar como saida principal do OpenTony
- se vier em chunks, anexar ao bloco atual

### `assistant_state`

- `typing`: mostrar indicador `digitando`
- `thinking`: mostrar indicador `pensando`

### `assistant_done`

- fechar o bloco de streaming atual

### `system`

- linha secundaria em cinza

### `error`

- linha em vermelho

### `status`

- se `content == "ready"`, marcar sessao como pronta

---

## Modelo de dados sugerido

```kotlin
data class OpenTonyDiscovery(
    val type: String,
    val protocolVersion: Int,
    val instanceId: String,
    val instanceName: String,
    val hostname: String,
    val cwd: String,
    val host: String,
    val port: Int,
    val webUrls: List<String>,
    val apiBaseUrl: String,
    val discoveryPort: Int
)

data class OpenTonyMessage(
    val type: String,
    val content: String? = null,
    val state: String? = null
)
```

---

## Exemplo de discovery UDP em Kotlin

```kotlin
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress

@Serializable
data class OpenTonyDiscovery(
    val type: String,
    val protocolVersion: Int,
    val instanceId: String,
    val instanceName: String,
    val hostname: String,
    val cwd: String,
    val host: String,
    val port: Int,
    val webUrls: List<String>,
    val apiBaseUrl: String,
    val discoveryPort: Int
)

suspend fun discoverOpenTonys(
    port: Int = 41650,
    timeoutMs: Int = 1500
): List<OpenTonyDiscovery> = withContext(Dispatchers.IO) {
    val socket = DatagramSocket()
    socket.broadcast = true
    socket.soTimeout = timeoutMs

    val requestBytes = "OPENTONY_DISCOVER_V1".toByteArray(Charsets.UTF_8)
    val broadcast = InetAddress.getByName("255.255.255.255")
    val request = DatagramPacket(requestBytes, requestBytes.size, broadcast, port)
    socket.send(request)

    val results = linkedMapOf<String, OpenTonyDiscovery>()
    val json = Json { ignoreUnknownKeys = true }
    val startedAt = System.currentTimeMillis()

    while (System.currentTimeMillis() - startedAt < timeoutMs) {
        try {
            val buffer = ByteArray(8192)
            val response = DatagramPacket(buffer, buffer.size)
            socket.receive(response)
            val raw = String(response.data, 0, response.length, Charsets.UTF_8)
            val parsed = json.decodeFromString(OpenTonyDiscovery.serializer(), raw)
            results[parsed.instanceId] = parsed
        } catch (_: Exception) {
            break
        }
    }

    socket.close()
    results.values.toList()
}
```

---

## Exemplo de cliente Socket.IO em Kotlin

Use um client Socket.IO para Android/Java e conecte no `apiBaseUrl`.

Fluxo:

1. conectar
2. emitir `start`
3. ouvir `message`
4. emitir `message` com o prompt do usuario
5. emitir `stop` ou `restart` quando necessario

Pseudo-fluxo real do app:

```text
connect -> emit("start") -> on("message") -> render terminal
send prompt -> emit("message", mapOf("content" to prompt))
stop -> emit("stop")
restart -> emit("restart")
```

---

## Comportamento visual do terminal

Para ficar bonito no celular:

- fundo preto `#050505`
- texto claro `#f5f5f5`
- fonte monospace
- cantos arredondados nas mensagens
- stream em tempo real sem "piscar" toda a tela
- autoscroll so quando o usuario estiver no fim da lista
- input com placeholder curto

### Layout recomendado

- topo com nome da instancia + IP
- area central com historico
- rodape com:
  - campo de prompt
  - botao enviar
  - botao parar

---

## Permissoes Android necessarias

No `AndroidManifest.xml`:

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
<uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />
```

Se for fazer scan mais avancado por interfaces/sub-redes, voce pode adicionar:

```xml
<uses-permission android:name="android.permission.CHANGE_WIFI_MULTICAST_STATE" />
```

---

## Prompt pronto para colar no Android Studio AI

```text
Crie um app Android em Kotlin com Jetpack Compose chamado OpenTony LAN.

Objetivo:
- descobrir instancias OpenTony na rede local via UDP broadcast
- payload UDP: OPENTONY_DISCOVER_V1
- porta UDP: 41650
- parsear a resposta JSON do OpenTony
- listar as instancias encontradas em cards
- ao tocar em uma instancia, conectar via Socket.IO no apiBaseUrl
- emitir o evento "start" ao conectar
- permitir enviar prompts emitindo o evento "message"
- renderizar eventos recebidos em uma tela estilo terminal/chat
- suportar os tipos: assistant, assistant_state, assistant_done, system, error, status
- ter botao restart emitindo "restart"
- ter botao stop emitindo "stop"
- usar arquitetura MVVM
- separar camadas data, ui e viewmodel
- usar tema escuro com visual bonito tipo terminal moderno
- usar fonte monospace nas mensagens
- implementar autoscroll inteligente
- manter historico da sessao apenas em memoria

Dados do protocolo:
- discovery HTTP fallback: GET /api/discovery
- socket.io path: /socket.io
- eventos enviados: start, stop, restart, message
- evento recebido: message
- tambem ouvir exit
```

---

## Resumo prático

Se quiser a rota mais simples:

1. rode `bun run web` no PC
2. descubra via UDP broadcast
3. conecte no `apiBaseUrl`
4. use `Socket.IO`
5. renderize `message.type`

Isso te entrega um cliente Android nativo para OpenTony na LAN sem precisar escanear IP por IP.
