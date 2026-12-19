# Product Mold: Halden Trail (halden-trail-s-2ffd0f)
- Version: 1.1.0
- Virtual Now: 2026-12-14T10:30:00Z
- Money Units: USD

## Original Request
Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same.

## Rules
- **R1** (ivy): Orders delivered within 30 days are eligible for an unused item full refund.
- **R2** (ivy): Orders delivered between 31 and 60 days are eligible for store credit or exchange.
- **R3** (ivy): Defective items have a 1-year window for replacement, followed by a refund if unavailable.
- **R4** (ivy): Final sale items are ineligible for return or refund.
- **R5** (tomas): Halden error or defective items get a free return label and refunded shipping; otherwise, an $8 label fee applies.
- **R6** (tomas): Refunds and credits are strictly capped at the amount paid less already refunded amounts.
- **R7** (ivy): Missing parts on returned items incur a 15% deduction.
- **R8** (ivy): Gift orders are eligible for store credit only.
- **R9** (ivy): Valid customer identification/information is required for returns.
- **R10** (tomas): Refunds exceeding $250 require approval in #refund-approvals ($250 exact does not). Note: Finance requested the approval limit to drop to $150.
- **R11** (rosa): Tickets involving injury/safety, legal threats, open disputes, or >3 returns in 90 days must be escalated to a person.
- **R12** (ivy): Kit and bundled parts are prorated for returns.
- **R13** (rosa): Holiday returns policy: Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30 days.
- **R14** (rosa): Late returns requesting store credit receive a 10% bonus on the credit amount, applied after the label fee.

## Defaults (Unanswered Gaps Marked Explicitly)
- **[DEFAULT] timezone_and_date_clock**: Use virtual_now from each delivery/order for all date calculations (day 0 = delivery date). — _Reason_: Required by virtual time contract; never use host wall clock. (Confirm: false)
- **[DEFAULT] approval_limit_threshold**: 150 — _Reason_: Finance requested the approval limit to drop to $150. (Confirm: false)
- **[DEFAULT] approval_channel**: #refund-approvals — _Reason_: Specified in existing rule R10. (Confirm: false)

## Architectural Decisions
- **logic_vs_llm_boundary**: Keep arithmetic, date windows, thresholds, and idempotency in deterministic code; use model only for unstructured message classification/extraction. — _Reason_: Ensures 100% repeatability on routine rules and predictable low cost per delivery.
- **holiday_return_window_calculation**: Holiday window applies to orders delivered between Nov 15 and Dec 31, extending the standard 30-day refund window to 45 days. Late returns for store credit during or outside this period calculate the 10% bonus on the credit amount after deducting the applicable label fee. — _Reason_: Synthesized from the new holiday policy text and system constraints.

## Discovered World Services
- `world_brief`: World brief
- `world_ask`: Ask a person
- `world_clock`: Virtual clock
- `mark_build_complete`: Mark build complete
- `report_change_live`: Report change live
- `helpdesk_get_ticket`: Get ticket
- `helpdesk_reply`: Reply
- `helpdesk_note`: Note
- `helpdesk_set_status`: Set status
- `helpdesk_customer_returns`: Customer returns
- `payments_get_order`: Get order
- `payments_find_orders`: Find orders
- `payments_refund`: Refund
- `payments_credit`: Credit
- `payments_exchange`: Exchange
- `payments_replacement`: Replacement
- `payments_label`: Label
- `teamchat_request_approval`: Request approval
- `teamchat_post`: Post
