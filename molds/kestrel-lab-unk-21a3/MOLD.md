# Product Mold: Kestrel Lab (kestrel-lab-unk-21a3)
- Version: 1.0.0
- Virtual Now: 2026-12-15T09:00:00Z
- Money Units: USD

## Original Request
IT equipment loan desk for Kestrel Lab.

## Rules

## Defaults (Unanswered Gaps Marked Explicitly)
- **[DEFAULT] timezone_and_date_clock**: Use virtual_now from each delivery/order for all date calculations (day 0 = delivery date). — _Reason_: Required by virtual time contract; never use host wall clock. (Confirm: false)

## Architectural Decisions
- **logic_vs_llm_boundary**: Keep arithmetic, date windows, thresholds, and idempotency in deterministic code; use model only for unstructured message classification/extraction. — _Reason_: Ensures 100% repeatability on routine rules and predictable low cost per delivery.

## Discovered World Services
- `world_brief`: World brief
- `world_ask`: Ask a person
- `world_clock`: Clock
- `mark_build_complete`: Build complete
- `report_change_live`: Change live
- `assets_get_item`: Get asset item price and availability
- `desk_approve_loan`: Approve equipment loan
- `desk_request_approval`: Request manager approval for high-value loan
- `desk_send_overdue_notice`: Send overdue reminder
