# High-Level Semantic Graph Operations

Jarvis uses high-level, atomic operations. The planner must never generate low-level primitive mutations (such as deleting an edge, creating a node, and then creating two new edges manually).

## 1. Supported Atomic Operations

### `insert_between`
Inserts a new node directly between two existing connected nodes.
```json
{
  "op": "insert_between",
  "from_ref": "Account Activation",
  "to_ref": "Welcome Message",
  "label": "Create Customer Profile",
  "node_type": "process"
}
```
- **Preconditions**: Exactly one direct edge exists from `from_ref` to `to_ref`.
- **Postconditions**: The existing edge is replaced by `from_ref -> new_node -> to_ref`, preserving any existing label on the incoming edge.
- **Before Pattern ("Before Y add X" / "قبل Y ضيف X")**: Look up Y's predecessor P in CURRENT GRAPH, and emit `insert_between` with `from_ref: P`, `to_ref: Y`, `label: X`.

---

### `add_step`
Appends a step sequentially after an existing node.
```json
{
  "op": "add_step",
  "from_ref": "Account Activation",
  "label": "Fraud Check",
  "node_type": "process",
  "edge_label": null
}
```
- **Preconditions**: If `from_ref` already has multiple outgoing edges, target branch must be specified or clarified.
- **Postconditions**: If `from_ref` had a single outgoing edge to $T$, the new node is spliced in: `from_ref -> new_node -> T`. If `from_ref` was a terminal leaf, connects `from_ref -> new_node`.

---

### `connect`
Creates a directed edge between two existing nodes with an optional condition label.
```json
{
  "op": "connect",
  "from_ref": "Create Customer Profile",
  "to_ref": "Account Activation",
  "edge_label": "Failed"
}
```
- **Crucial Rule**: `edge_label` is passed directly inside `connect`. **Never** emit a disconnected `set_edge_label` for an edge that does not yet exist.

---

### `disconnect`
Removes an existing directed edge between two nodes.
```json
{
  "op": "disconnect",
  "from_ref": "User Creation",
  "to_ref": "Email Verification"
}
```

---

### `rename`
Renames an existing node without modifying its ID, connections, or neighbor structure.
```json
{
  "op": "rename",
  "ref": "Welcome Message",
  "label": "Send Welcome Email"
}
```
- **Invariants**: Must not delete or re-create the node. Must not alter incoming or outgoing edges.

---

### `remove`
Deletes a node and safely reconnects the flow.
```json
{
  "op": "remove",
  "ref": "Email Verification",
  "reconnect": true
}
```
- **Postconditions**: When `reconnect: true` (default), incoming predecessors connect directly to outgoing successors. The LLM must not emit redundant `connect` operations when removing a step.

---

### `set_edge_label`
Updates the condition label on an **already existing** direct edge.
```json
{
  "op": "set_edge_label",
  "from_ref": "Verification Successful?",
  "to_ref": "Account Activation",
  "edge_label": "Approved"
}
```
