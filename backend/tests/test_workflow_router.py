from models.workflow import WorkflowMetadata, WorkflowRoute
from services.workflow_router import WorkflowRouter


WORKFLOWS = [
    WorkflowMetadata(id="w1", title="User Onboarding", summary="account verification activation welcome", node_labels=["Create Account", "Email Verification", "Account Activation", "Welcome Message"]),
    WorkflowMetadata(id="w2", title="Payment Refund", summary="refund approval payment reversal notification", node_labels=["Refund Request", "Refund Approval", "Payment Reversal"]),
]


class FakeModel:
    def __init__(self, result: WorkflowRoute) -> None: self.result = result
    def route(self, transcript, workflows): return self.result


def test_no_workflows_creates_new() -> None:
    assert WorkflowRouter().route("anything", []).action == "new_workflow"


def test_explicit_new_flow_skips_model() -> None:
    assert WorkflowRouter().route("اعمل flow جديد لعملية الموظفين", WORKFLOWS).action == "new_workflow"


def test_title_match() -> None:
    result = WorkflowRouter().route("update Payment Refund", WORKFLOWS)
    assert (result.action, result.workflow_id, result.method) == ("existing_workflow", "w2", "deterministic")


def test_summary_match() -> None:
    assert WorkflowRouter().route("بعد payment reversal ضيف audit", WORKFLOWS).workflow_id == "w2"


def test_node_label_match() -> None:
    assert WorkflowRouter().route("بعد Email Verification ضيف Fraud Check", WORKFLOWS).workflow_id == "w1"


def test_unrelated_command_defaults_to_new_workflow() -> None:
    result = WorkflowRouter().route(
        "جورج عندنا CRM و WhatsApp agents وعايز نبدأ عملية سيلز جديدة",
        WORKFLOWS,
    )
    assert (result.action, result.method) == ("new_workflow", "rule")


def test_ambiguous_deterministic_match() -> None:
    workflows = [
        WorkflowMetadata(id="w1", title="Customer Verification", summary="customer verification", node_labels=["Verification"]),
        WorkflowMetadata(id="w2", title="Payment Verification", summary="payment verification", node_labels=["Verification"]),
    ]
    result = WorkflowRouter().route("بعد verification ضيف Email", workflows)
    assert result.action == "clarification"
    assert result.candidates == ["w1", "w2"]


def test_invalid_llm_id_becomes_clarification() -> None:
    model = FakeModel(WorkflowRoute(action="existing_workflow", workflow_id="w99", method="llm"))
    result = WorkflowRouter(model).route("account audit logging", WORKFLOWS)
    assert result.action == "clarification"


def test_llm_fallback_can_select_valid_id() -> None:
    model = FakeModel(WorkflowRoute(action="existing_workflow", workflow_id="w1", method="llm"))
    result = WorkflowRouter(model).route("account audit logging", WORKFLOWS)
    assert result.workflow_id == "w1"
