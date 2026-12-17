# @chaincraft/protocol

Wire types and schemas for the ChainCraft game server: server and client WebSocket messages, projected game state, state-change events, prompts and the REST request/response shapes.

This package has no dependency on `@chaincraft/runtime`. Clients install it to type what they send to and receive from the game server.

For how a client is launched and connects, see [client-launch-contract.md](https://github.com/chaincraftgames/chaincraft-game-client/blob/main/docs/client-launch-contract.md).

## Install

```sh
npm install @chaincraft/protocol
```

## Entry points

- `@chaincraft/protocol`: everything a game client uses.
- `@chaincraft/protocol/platform`: listing games, creating sessions and joining players. The ChainCraft platform makes these calls; clients get their session, player and token from the launch URL.

## Versioning

`PROTOCOL_VERSION` changes only on breaking wire changes, and the server sends it in `sync.protocolVersion`. Additive changes keep the same version, so ignore message types and event kinds you don't recognize. The npm version is separate.
