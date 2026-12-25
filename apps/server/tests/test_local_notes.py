from app.ai.local_notes import summarize


def test_local_recaps_preserve_languages_and_distinguish_commitments():
    result = summarize(["Launch on Tuesday.", "I will send the report.", "kal report bhejunga",
                        "ہم نے فیصلہ کیا کہ جمعہ کو کام شروع ہوگا۔", "When can we ship?"])
    assert result["decisions"] == [(0, "Launch on Tuesday."), (3, "ہم نے فیصلہ کیا کہ جمعہ کو کام شروع ہوگا۔")]
    assert result["actions"] == [(1, "I will send the report."), (2, "kal report bhejunga")]
    assert result["questions"] == [(4, "When can we ship?")]


def test_local_recap_is_bounded_and_skips_repeats():
    result = summarize(["okay", "um yeah", "Product launch agenda.", "product launch agenda!"] +
                       [f"Topic number {n}" for n in range(40)])
    assert len(result["points"]) <= 4
    assert not any(summarize(["uh", "um yeah", "ok"]).values())
    assert summarize(["Ship on Tuesday.", "Ship on Tuesday!"])["decisions"] == [(0, "Ship on Tuesday.")]
