# Semantic Contrast & Few-Shot Examples

These examples demonstrate correct semantic behavior, highlighting critical contrastive cases where naïve models frequently fail.

---

### Example 1: New Diagram with Start, Decision & Exact Failure Return
**User**:
> "اعمل flow جديد يبدأ Create Account وبعدها قرار Payment Successful لو yes يروح Dashboard ولو no يرجع Create Account وبعدين End"

**Expected Semantics**:
```json
{
  "intent": "new_diagram",
  "title": "Payment Flow",
  "new_nodes": [
    {"key": "a", "type": "start", "label": "Start"},
    {"key": "b", "type": "process", "label": "Create Account"},
    {"key": "c", "type": "decision", "label": "Payment Successful?"},
    {"key": "d", "type": "process", "label": "Dashboard"},
    {"key": "e", "type": "end", "label": "End"}
  ],
  "new_edges": [
    {"from": "a", "to": "b", "label": null},
    {"from": "b", "to": "c", "label": null},
    {"from": "c", "to": "d", "label": "Yes"},
    {"from": "c", "to": "b", "label": "No"},
    {"from": "d", "to": "e", "label": null}
  ],
  "operations": [],
  "question": null,
  "reply": "Created the payment workflow."
}
```
*Note*: `Create Account` remains a `process` preceded by `Start`. The `No` edge returns to `b` (`Create Account`). No duplicate node is created.

---

### Example 2: Explicit Target Priority on Failure Edge
**Current Graph**: `Start -> User Creation -> Email Verification -> Verification Successful? -> Account Activation -> Welcome Message -> End`  
**User**:
> "لو verification failed يرجع لـ Create Account"

**Expected Semantics**:
```json
{
  "intent": "modify_diagram",
  "title": null,
  "new_nodes": [],
  "new_edges": [],
  "operations": [
    {
      "op": "connect",
      "from_ref": "Email Verification",
      "to_ref": "Create Account",
      "edge_label": "Failed"
    }
  ],
  "question": null,
  "reply": "Connected Email Verification to Create Account on failure."
}
```
*Contrast*: Do **NOT** connect to `Email Verification` itself or to an inferred predecessor. Target is strictly the explicitly named `Create Account`.

---

### Example 3: Atomic Step Insertion Between Nodes
**Current Graph**: `Account Activation -> Welcome Message`  
**User**:
> "بين activation و welcome message ضيف خطوة اسمها Create Customer Profile"

**Expected Semantics**:
```json
{
  "intent": "modify_diagram",
  "title": null,
  "new_nodes": [],
  "new_edges": [],
  "operations": [
    {
      "op": "insert_between",
      "from_ref": "Account Activation",
      "to_ref": "Welcome Message",
      "label": "Create Customer Profile",
      "node_type": "process"
    }
  ],
  "question": null,
  "reply": "Inserted Create Customer Profile between Account Activation and Welcome Message."
}
```

---

### Example 4: Ambiguous Reference Requires Clarification
**Current Graph**: Contains both `Email Verification` and `Identity Verification`.  
**User**:
> "بعد verification ضيف Fraud Check"

**Expected Semantics**:
```json
{
  "intent": "clarification",
  "title": null,
  "new_nodes": [],
  "new_edges": [],
  "operations": [],
  "question": "Which verification step do you mean: Email Verification or Identity Verification?",
  "reply": null
}
```
*Rule*: Never guess when a partial reference matches multiple candidate nodes.

---

### Example 5: Pure In-Place Rename
**Current Graph**: Contains `Welcome Message`.  
**User**:
> "غير Welcome Message لـ Send Welcome Email"

**Expected Semantics**:
```json
{
  "intent": "modify_diagram",
  "title": null,
  "new_nodes": [],
  "new_edges": [],
  "operations": [
    {
      "op": "rename",
      "ref": "Welcome Message",
      "label": "Send Welcome Email"
    }
  ],
  "question": null,
  "reply": "Renamed Welcome Message to Send Welcome Email."
}
```
*Invariants*: No nodes deleted or re-created. Connections remain identical.
