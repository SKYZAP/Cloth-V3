## Changed
- Spec → Ship has one route instead of three: Grill, Build, Review. Grill writes the spec and always waits for you to approve it. The main agent builds the feature itself, and only splits the work into tickets for helper agents when the parts touch different files. Review runs two checks, and the main agent fixes what they find.
- Spec → Ship is faster and cheaper: on the benchmark tasks it took 43 minutes instead of 116 and cost less than half as much, with every hidden test passing.
