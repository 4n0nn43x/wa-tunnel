# wa-tunnel

TCP tunneling through WhatsApp — route all your internet traffic over WhatsApp data.

Useful when your carrier gives unlimited WhatsApp data, on airplane WiFi that includes social networks, or any network where only WhatsApp traffic passes freely.

```
[Device] → wa-tunnel client → WhatsApp → wa-tunnel server → Proxy → Internet
```

## How it works

Data is chunked and sent as WhatsApp messages between two accounts. From the carrier's perspective it's normal WhatsApp usage. Responses are batched and brotli-compressed to reduce message count by **6–8×** compared to a naive approach.

## Requirements

- Node.js 18+
- Two WhatsApp numbers (one for the server, one for the client)
- A VPS or remote server for the server side

## Installation

```bash
git clone https://github.com/4n0nn43x/wa-tunnel.git
cd wa-tunnel
npm install
npm run build
```

## Server setup (on your VPS)

Install a local proxy on the VPS (e.g. squid):

```bash
apt install squid -y
```

Start the wa-tunnel server:

```bash
# With QR code (scan with WhatsApp on first run)
npm run server -- localhost 3128 <client-phone-number>

# With pairing code — no QR scan needed
npm run server -- localhost 3128 --phone-number <server-phone-number>
```

When using `--phone-number`, an 8-digit code will appear in the terminal.
On your phone: **WhatsApp → Settings → Linked Devices → Link a Device → Link with phone number instead** — enter the code.

### Multi-client (optional)

One server number can serve multiple clients simultaneously:

```bash
npm run server -- localhost 3128 --client-wa-nums 22961234567,33612345678
```

Omitting `--client-wa-nums` accepts connections from any number.

## Client setup (on your phone or computer)

```bash
# With QR code
npm run client -- 1080 <server-phone-number>

# With pairing code
npm run client -- 1080 <server-phone-number> --phone-number <your-phone-number>
```

This starts a local TCP listener on port 1080. Point your system proxy or browser to `localhost:1080`.

### On Android (Termux)

```bash
pkg install nodejs git
git clone https://github.com/4n0nn43x/wa-tunnel.git
cd wa-tunnel && npm install && npm run build
node dist/client.js 1080 <server-phone-number> --phone-number <your-number>
```

Then in Android WiFi settings: **Proxy → Manual → localhost:1080**.

For all traffic including mobile data, use **SocksDroid** or **NekoBox** pointed at `localhost:1080`.

## Usage

Once both client and server are connected:

```bash
# Test with curl
curl -x localhost:1080 https://httpbin.org/ip

# SSH through the tunnel
ssh root@localhost -p 1080
```

Works with Firefox, Chrome (via system proxy settings), curl, and any TCP-based tool.

## Android app

**wa-tunnel-app** wraps this into a full Android VPN app — see [wa-tunnel-app](../wa-tunnel-app).

## Options

| Flag | Description |
|---|---|
| `--phone-number` | Your WA number in E.164 format (e.g. `22961234567`) for pairing code auth |
| `--disable-files` | Disable file messages (use if your account can't send files) |
| `--client-wa-nums` | Server only: comma-separated allowed client numbers |
| `--transparent` | Server only: extract destination from first chunk — no upstream proxy needed (used by mobile app) |

## Performance

| | Without caching | With caching + files |
|---|---|---|
| `curl https://youtube.com` | 50–80 messages / 30–40s | **6–8 messages / 7–15s** |

## Architecture

```
src/
├── client.ts        # TCP listener → sendData
├── server.ts        # WA callback → proxy TCP (multi-client Maps)
├── wasocket.ts      # Baileys v7, pairing code, exponential backoff
├── protocol.ts      # sendData + processMessage (pure, testable)
├── constants.ts     # Shared constants
└── utils/
    ├── logger.ts    # Singleton pino logger
    └── buffer-utils.ts  # Iterative indexOfMulti, base64, splitBuffer
tests/
├── buffer-utils.test.ts
├── protocol.test.ts
└── socks5.test.ts
```

## Development

```bash
npm run typecheck   # TypeScript check
npm test            # Vitest unit tests
npm run build       # Build to dist/
npm run dev:client  # Run client directly with tsx
npm run dev:server  # Run server directly with tsx
```

## Disclaimer

Using this may get your WhatsApp account banned. Use a dedicated number, not your personal account.

## License

ISC
