# Known Failure Modes & Anti-Patterns

This document catalogues real-world failure modes observed in Jarvis/Mark and specifies why they are rejected.

---

### Anti-Pattern 1: Conflating the First Process Step with the Start Event
- **Symptom**: User says *"البداية Create Account"*, and model creates `Create Account` with `type: "start"` or omits the formal `Start` event.
- **Why it breaks**: In BPMN and Dagre layout, a `start` node is a non-activity boundary event. An activity converted to `start` cannot accept return loops or retry edges.
- **Correct Behavior**: Emit `Start (start) -> Create Account (process)`.

---

### Anti-Pattern 2: Routing Failure Edges to Inferred Proximity
- **Symptom**: User says *"لو verification failed يرجع لـ Create Account"*, but model routes the `No`/`Failed` edge to `Email Verification` or immediate predecessor instead.
- **Why it breaks**: Naïve language models tend to connect branches to the most immediate prior step. This violates the user's explicit business requirement.
- **Correct Behavior**: Always route to the exact named node (`Create Account`). If that node cannot be uniquely matched, return `clarification`.

---

### Anti-Pattern 3: Emitting `set_edge_label` Before Edge Creation
- **Symptom**: Model emits:
  1. `connect(from="A", to="B")`
  2. `set_edge_label(from="A", to="B", edge_label="Failed")`
- **Why it breaks**: Trying to mutate edge attributes separately introduces race conditions and ordering failures.
- **Correct Behavior**: Pass `edge_label` atomically inside `connect(from="A", to="B", edge_label="Failed")`.

---

### Anti-Pattern 4: Guessing When Reference Is Ambiguous
- **Symptom**: The graph contains `Email Verification` and `Phone Verification`. User says *"شيل verification"*. Model randomly picks one.
- **Why it breaks**: Destructive or ambiguous graph edits corrupt the user's diagram.
- **Correct Behavior**: Return `intent: "clarification"` with a concise question: *"Which step do you want to remove: Email Verification or Phone Verification?"*.

---

### Anti-Pattern 5: Re-creating Unrelated Nodes or Topology
- **Symptom**: To rename `Welcome Message` or insert a step, model wipes out and regenerates the entire graph.
- **Why it breaks**: Destroys node IDs, history, layout stability, and user undo history.
- **Correct Behavior**: Use `rename` or `insert_between`. Never rewrite unchanged subgraphs.

---

### Anti-Pattern 6: Outputting Presentation Coordinates or Markdown
- **Symptom**: Model includes `x`, `y`, Mermaid code, or explanation sentences outside JSON.
- **Why it breaks**: Jarvis uses a deterministic layout engine (Dagre) and strictly expects schema JSON.
- **Correct Behavior**: Output ONLY valid structured JSON according to the schema.
