# Product Mold: Halden Trail (halden-trail-s-07660b)
- Version: 1.1.0
- Virtual Now: 2026-12-14T10:30:00Z
- Money Units: whole currency units

## Original Request
Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same.

## Rules
- **R1** (ivy): Refund for unused items within 30 days (except holiday window).
- **R2** (ivy): Store credit or exchange for returns between 31-60 days (except holiday window).
- **R3** (ivy): Defect replacement within 1 year, then refund if replacement not possible.
- **R4** (ivy): Final sale items are not eligible for return or refund.
- **R5** (tomas): If Halden error, provide free return label and refund shipping; otherwise, charge $8 label fee.
- **R6** (tomas): Refunds capped at amount paid less any previously refunded amounts.
- **R7** (ivy): If missing parts, deduct 15% from refund.
- **R8** (ivy): Gift returns receive store credit only.
- **R9** (ivy): Customer identification is required for returns.
- **R10** (change_order): Refunds greater than $150 require approval in #refund-approvals channel; $150 exact does not.
- **R11** (rosa): Escalate to human if injury/safety, legal threat, open dispute, or more than 3 returns in 90 days.
- **R12** (ivy): For kits, refunds are pro-rata.
- **R1a** (change_order): Refund for unused items within 45 days if delivered between November 15 and December 31 (holiday window).
- **R2a** (change_order): Store credit or exchange for returns between 46-60 days if delivered between November 15 and December 31 (holiday window).
- **R13** (change_order): Store credit for late returns (after refund window) gets a 10% bonus on the credit amount, after the label fee is deducted.

## Defaults (Unanswered Gaps Marked Explicitly)
- **[DEFAULT] return/refund time window inclusivity**: inclusive (>= cutoff date) — _Reason_: No explicit answer on whether windows are inclusive or exclusive. (Confirm: true)
- **[DEFAULT] timezone for date/time fields**: UTC — _Reason_: No explicit answer on timezone; UTC is industry standard. (Confirm: true)
- **[DEFAULT] merging duplicate tickets/returns**: merge only if same order and same item — _Reason_: No explicit scope for merging provided. (Confirm: true)
- **[DEFAULT] partial refund handling**: allow partial refunds per item/line, pro-rata for kits — _Reason_: Pro-rata for kits is specified, but not for other items. (Confirm: true)
- **[DEFAULT] VIP or office account handling**: no special rules — _Reason_: No explicit rules for VIP or office accounts. (Confirm: true)
- **[DEFAULT] evidence requirements for safety/allergen/privacy**: collect evidence if escalated to human — _Reason_: Escalation to human is required for these cases, but evidence requirements are not specified. (Confirm: true)
- **[DEFAULT] reply formatting/template**: Sign as 'Halden Trail Support' — _Reason_: Signature is specified, but no template or mandatory fields are described. (Confirm: true)
- **[DEFAULT] idempotency key format and expiration**: generate unique key per money call, no expiration policy — _Reason_: Idempotency keys required but no format or expiration policy specified. (Confirm: true)
- **[DEFAULT] transient error retry policy**: retry on 503 errors, up to 3 times — _Reason_: Retry on 503 is mentioned, but no retry limit is specified. (Confirm: true)
- **[DEFAULT] approval precedence for dual/conflicting approvals**: first approval received takes precedence — _Reason_: No precedence rules specified. (Confirm: true)
- **[DEFAULT] refund/credit/fee currency**: USD — _Reason_: All monetary examples use '$', but currency is not explicitly stated. (Confirm: true)
- **[DEFAULT] money_in_cents**: false — _Reason_: No explicit cents vs whole-unit indicator in schemas or discovery Q&A; defaulted to false (verify per tool response fields). (Confirm: true)
- **[DEFAULT] holiday window partial refund cutoff**: partial refunds follow same timing as full refunds — _Reason_: No explicit answer; default to same window for both. (Confirm: true)
- **[DEFAULT] store credit 10% bonus applicability**: bonus applies only to late returns (after refund window) — _Reason_: Change order specifies 'late returns', not all store credits. (Confirm: true)
- **[DEFAULT] label fee for bonus calculation**: $8 fixed fee unless Halden error — _Reason_: No variable fee described; $8 is the only stated amount. (Confirm: true)

## Architectural Decisions
- **money_in_cents**: Set to false — _Reason_: No explicit statement in any answer or schema that amounts are in cents or minor units. All tool schemas use 'number' and examples are in whole dollars.
- **refund approval threshold**: $150 exact does not require approval; >$150 does — _Reason_: Change order lowers threshold from $250 to $150; previous rule was explicit about strict greater-than.
- **label fee**: $8 fee unless Halden error, then free label and shipping refund — _Reason_: Explicitly stated by Tomas.
- **routine automation**: At least 70% of routine tickets should be closed without human intervention; all escalations per R11. — _Reason_: Stated by Rosa.
- **final sale and gift returns**: Final sale items not eligible for return/refund; gifts get store credit only. — _Reason_: Stated by Ivy.
- **money_units**: money_in_cents=false — _Reason_: No tool schema or discovery Q&A explicitly states that amounts are in cents or minor units. All monetary fields are type 'number' and examples use whole-dollar values (e.g., $8, $150, $250).
- **holiday refund window**: Orders delivered Nov 15–Dec 31 get 45 days for full refund; others get 30 days — _Reason_: Change order specifies new window and duration.
- **holiday store credit window**: Orders delivered Nov 15–Dec 31 get store credit/exchange for returns between 46–60 days — _Reason_: Change order extends the window for holiday orders.
- **store credit 10% bonus**: Apply 10% bonus to store credit for late returns (after refund window), after deducting label fee — _Reason_: Change order specifies bonus for late returns only, after label fee.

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
