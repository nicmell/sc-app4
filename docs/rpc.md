# The RPC

A client talks to the RPC quark in sclang with JSON-RPC 2.0, through a bridge or directly over UDP. A request is the OSC message `/rpc` with the type `,b` and the JSON text, in one datagram to the language port of sclang. A response or a notification is one line of JSON in one datagram. `packages/sclang-rpc/src/protocol.ts` holds the types of every method and notification.

## Methods

| Method | What it does |
| --- | --- |
| `hello` | Returns `Info`, releases every handle and stops every subscription. |
| `eval` | Evaluates code. Returns the result, and the ~variables that the code changed. |
| `inspect` | Returns the children of an object. |
| `perform` | Calls a method of an object, with arguments. |
| `release` | Releases handles, or all of them. |
| `roots`, `pin`, `unpin` | Name objects to start an inspection from. |
| `subscribe`, `unsubscribe` | Follow an object, with the notification `changed`. |
| `watchEnvironment` | Reports the changes of ~variables, with the notification `envChanged`. |
| `methods`, `apis`, `classes`, `classInfo`, `history` | Describe the RPC, the class library and the history. |

## Objects and handles

- An object description, `ObjectRef`, has a `handle` for every object but nil, Boolean, numbers, Symbol and Char. The quark keeps the object while its handle lives.
- A target names the object of a method: a `handle`, an `env` variable without the tilde, an interpreter variable from `a` to `z`, a `pin` or a `class`.
- `hello` calls `Objects.reset`, which releases every handle and stops every subscription. Without a connection, sclang has no other sign that a page went away, so a page says hello after each new connection.

## Subscriptions

```mermaid
sequenceDiagram
  participant Client as Client
  participant Quark as RPC quark
  Client->>Quark: subscribe, with the target env freq
  Quark-->>Client: the id of the subscription, and the ref of the object
  loop every 0.25 s, in a SkipJack
    Quark->>Quark: resolve the target, compare class, asString and size
  end
  Quark-->>Client: changed, with the id and the new ref, when they differ
  Client->>Quark: unsubscribe, with the id
```

- A subscription resolves its target again at each check, so it sees a ~variable that gets a new value.
- `subscribe` refuses a target that does not resolve, such as a ~variable that does not exist yet.
- The parameter `interval` changes the period of 0.25 s.

## The API registry

- `API` registers the `rpc_*` methods of `RPC`, `Objects` and `Lang` in the namespace `rpc`. A request names them without a prefix.
- `API` loads the `apis/*.rpc.scd` files of the installed quarks. Each file returns an Event of functions, which become the methods `<file>.<selector>`, such as `lsp.start` and `document.setCurrent`.
- The quark answers each request at its address, and sends notifications to the address of the last request.
