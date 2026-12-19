# Product Mold: Halden Trail (halden-trail-s-6545b2)
- Version: 1.1.0
- Virtual Now: 2026-12-14T10:30:00Z
- Money Units: USD

## Original Request
Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same.

## Rules
- **R1** (ivy): 30 days unused return policy allows a full refund (extended to 45 days for orders delivered from Nov 15 to Dec 31).
- **R2** (ivy): 31-60 days return policy offers store credit or exchange only.
- **R3** (ivy): 1 year defect policy provides replacement first, then refund if unavailable.
- **R4** (ivy): Final sale items are non-returnable.
- **R5** (tomas): Halden errors receive a free return label and a full refund of original shipping; non-error returns incur an $8 label fee.
- **R6** (tomas): Refunds are capped at total amount paid less already refunded amounts.
- **R7** (ivy): Incomplete returns or missing parts incur a 15% deduction.
- **R8** (ivy): Gift orders are eligible for store credit only.
- **R9** (ivy): Valid identification or order reference details are required for returns.
- **R10** (tomas): Refunds exceeding $150 require approval in the #refund-approvals channel ($150 exact does not require approval).
- **R11** (rosa): Mandatory human escalation triggers: injury/safety issues, legal threats, open disputes, and customers with more than 3 returns in 90 days.
- **R12** (ivy): Kits and bundled parts use pro-rata calculations for partial returns.
- **R13** (tomas): Store credit issued for late returns receives a 10% bonus on the credit amount, applied after deducting the label fee.

## Defaults (Unanswered Gaps Marked Explicitly)
- **[DEFAULT] monetary_unit**: integer_cents — _Reason_: Standard financial integration practice for accuracy, preventing floating-point rounding errors. (Confirm: true)
- **[DEFAULT] signature_format**: Halden Trail Support — _Reason_: Specified by Ivy Chen in the support policy notes. (Confirm: false)
- **[DEFAULT] approval_channel**: #refund-approvals — _Reason_: Explicitly stated by Tomas Reyes for approvals. (Confirm: false)
- **[DEFAULT] retry_policy_503**: Exponential backoff with jitter on 503 errors and transient helpdesk failures — _Reason_: Sam Okoro noted that the helpdesk sometimes returns 503 and requires retries. (Confirm: false)
- **[DEFAULT] idempotency_handling**: Include idempotency keys on every money call and handle duplicate webhook events (e.g., approval.decided arriving twice) — _Reason_: Required per Sam Okoro's technical specifications. (Confirm: false)

## Architectural Decisions
- **Operational Success Metric**: Aim for at least 70% of routine tickets closed without human intervention while maintaining zero policy breaches. — _Reason_: Stated as the primary operational goal by Rosa Mendes.
- **Environment Mode**: Run strictly in test mode. — _Reason_: Explicitly mandated by Sam Okoro.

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
