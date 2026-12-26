# @chaincraftgames/protocol

Wire types and schemas for the ChainCraft game server: server and client WebSocket messages, projected game state, state-change events, prompts and the REST request/response shapes.

This package has no dependency on `@chaincraftgames/runtime`. Clients install it to type what they send to and receive from the game server.

For how a client is launched and connects, see [client-launch-contract.md](https://github.com/chaincraftgames/chaincraft-game-client/blob/main/docs/client-launch-contract.md).

## Install

```sh
npm install @chaincraftgames/protocol
```

## Entry points

- `@chaincraftgames/protocol`: everything a game client uses.
- `@chaincraftgames/protocol/host`: the game hosting API. Listing games, creating sessions and joining players, which whatever hosts the server calls; clients get their session, player and token from the launch URL. Also the `SessionEvent`s the server sends to its host.

## Versioning

`PROTOCOL_VERSION` changes only on breaking wire changes, and the server sends it in `sync.protocolVersion`. Additive changes keep the same version, so ignore message types and event kinds you don't recognize. The npm version is separate.
