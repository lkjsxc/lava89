"""Isolate only singleton candidate failures; retain the first exact green build."""

import contextlib


def run(work, base, entries, evidence, note, mode, automatic, state, candidate, release, reject, result):
    pending = [("full", entries)]
    rejected = []
    chosen = None
    with contextlib.ExitStack() as retained:
        while pending:
            label, group = pending.pop()
            output = evidence / label
            with q.candidate_locks(state, automatic, work), contextlib.ExitStack() as attempt:
                checked, ready, failure = candidate(attempt, work, base, group, output, note, mode)
                if failure:
                    if len(checked) == 1:
                        rejected.append((checked[0], failure, output))
                    else:
                        mid = (len(checked) + 1) // 2
                        left, right = (("first-half", "second-half") if label == "full"
                                       else (label + "-left", label + "-right"))
                        pending.extend(((right, checked[mid:]), (left, checked[:mid])))
                elif ready and chosen is None:
                    if label == "full":
                        return release(work, checked, ready)
                    chosen = (checked, ready)
                    retained.enter_context(attempt.pop_all())
        # Infrastructure failure or lock deferral above must not eject unproven entries.
        for entry, failure, output in rejected:
            reject(entry, failure, output)
        if chosen:
            with q.candidate_locks(state, automatic, work):
                return release(work, *chosen)
        result(f"NOT SHIPPED: no green candidate. Evidence: {evidence}")
        return 1
