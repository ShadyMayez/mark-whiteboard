# Graph Semantics & BPMN-Inspired Invariants

This document establishes the semantic rules governing workflow graph structures in Jarvis/Mark.

## 1. Node Roles & Semantics

| Semantic Concept | Node Type | Rules & Constraints |
|---|---|---|
| **Start** | `start` | Explicit entry event of a process. **No incoming sequence flows allowed**. Must have exactly 1 outgoing sequence flow in standard linear paths. |
| **End** | `end` | Explicit terminal event of a process. **No outgoing sequence flows allowed**. |
| **Process** | `process` | An activity or action, verb-oriented (e.g. `Create Account`, `Verify Email`, `Send Welcome Message`). |
| **Decision** | `decision` | A condition or question that produces mutually exclusive alternative paths (e.g. `Verification Successful?`, `Payment Approved?`). Must end with `?`. Must have $\ge 2$ outgoing edges with explicit condition labels. |

### Semantic Start vs. First Process
- Saying *"البداية Create Account"* or *"Start with Create Account"* means:
  `Start -> Create Account`
- `Create Account` remains a `process` node; it is **never** converted into a `start` node.
- Start and End nodes are semantic boundaries, not domain activities.

---

## 2. Sequence Flows, Branches & Conditions

- **Conditions belong strictly on edges**, never as separate pseudo-nodes.
  - Standard binary branch labels: `Yes` / `No`.
  - Condition branch labels: `Success` / `Failed`, `Approved` / `Rejected`, `Valid` / `Invalid`, `Retry`.
- **Directionality**: Every edge is directed from `source` to `target`.
- **Self-Loops**: Self-connections (`A -> A`) are strictly prohibited.
- **Feedback & Back Edges**:
  - Returning to an earlier step (e.g. on failure or retry) is an explicit directed edge from the source step or decision to the earlier process step.
  - Re-use the existing node! **Never create a duplicate node with the same label.**

---

## 3. Explicit Target Priority Rule

> **When the user explicitly names a source or target, that exact name overrides any structural proximity or default predecessor.**

Example:
```text
User: "لو verification failed يرجع لـ Create Account"
```
- **Source**: `Email Verification` (or `Verification Successful?`)
- **Explicit Target**: `Create Account`
- **Violation**: Connecting to `Email Verification` or an intermediate step.
- If the named target cannot be resolved uniquely in the graph, emit `status = clarification`. Do not guess.

---

## 4. Minimum-Edit Principle (Differential Preservation)

When modifying an existing workflow:
1. Modify **only** what the user requested.
2. Preserve all existing node labels, connections, and decision paths.
3. Do not inject unrequested error-handling steps or speculative logic.
4. If inserting step $Z$ between $X$ and $Y$, the existing edge $X \to Y$ is replaced by $X \to Z \to Y$. Everything else remains intact.
