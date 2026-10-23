from services.command_parser import parse_command
from fastapi.testclient import TestClient
from main import app


def test_exact_friday_and_end():
    result = parse_command("تمام Friday اعمل flow جديد للـ payment process وبعدها approval End شكرا")
    assert result.command == "اعمل flow جديد لل payment process وبعدها approval"
    assert result.start_found and result.end_found


def test_arabic_and_misspelled_start_markers():
    assert parse_command("فرايدي ضيف Fraud Check إند").command == "ضيف fraud check"
    assert parse_command("فرايداي ضيف Fraud Check").command == "ضيف fraud check"
    assert parse_command("Fridy ضيف Fraud Check").command == "ضيف fraud check"


def test_end_in_middle_does_not_truncate():
    result = parse_command("Friday اعمل خطوة End بعدها approval ثم النهاية")
    assert result.command == "اعمل خطوة end بعدها approval ثم النهاية"
    assert not result.end_found


def test_fallbacks_without_markers():
    assert parse_command("ضيف Fraud Check End").command == "ضيف fraud check"
    assert parse_command("Friday ضيف Fraud Check").command == "ضيف fraud check"
    assert parse_command("ضيف Fraud Check").command == "ضيف fraud check"


def test_marker_only_input_clarifies():
    result = parse_command("Friday End")
    assert result.command == ""
    assert result.clarification == "I didn't catch a command."


def test_mixed_arabic_english_transcript():
    result = parse_command("تمام فرايدي بعد verification ضيف OTP Check انتهى")
    assert result.command == "بعد verification ضيف otp check"


def test_finish_and_arabic_end_variants():
    assert parse_command("Friday add review Finish").command == "add review"
    assert parse_command("Friday ضيف مراجعة اند").command == "ضيف مراجعة"
    assert parse_command("Friday ضيف مراجعة انتهي").command == "ضيف مراجعة"


def test_repeated_friday_stop_phrase():
    result = parse_command("Friday بعد verification ضيف OTP Check Friday stop")
    assert result.command == "بعد verification ضيف otp check"
    assert result.start_found and result.end_found


def test_unsafe_natural_end_words_are_not_markers():
    assert parse_command("Friday add and review finished").command == "add and review finished"


def test_parse_command_endpoint():
    response = TestClient(app).post("/api/commands/parse", json={"transcript": "Friday بعد verification ضيف OTP End"})
    assert response.status_code == 200
    assert response.json() == {
        "raw_transcript": "Friday بعد verification ضيف OTP End",
        "command": "بعد verification ضيف otp",
        "start_found": True,
        "end_found": True,
        "clarification": None,
    }
