# Changelog

## 0.2.1
- Listing: link to Tagtrail (TODO tree) from the same author. No code changes.

## 0.2.0
- Update existing docstrings when the signature changes: added, renamed and reordered arguments, refreshed types. Your text is never deleted; removed arguments are only dropped after you confirm. Lightbulb quick fix and Ctrl+Alt+U.
- Class docstrings list `__init__` arguments; `@dataclass` fields become an Attributes section.
- New setting `docquill.omitTypesWhenHinted`.
- Report now also counts out-of-date docstrings.
- Pro: update every out-of-date docstring in a file; the full report lists them.

## 0.1.0
- First release: Google, NumPy and Sphinx docstrings from triple quotes or Ctrl+Alt+D.
- Pro: AI docstrings with your own Anthropic key or local Ollama, fill a whole file, full missing-docstring report.
- Korean UI.
