# Product Mold: Halden Trail (halden-trail-s-d3b71d)
- Version: 1.1.0
- Virtual Now: 2026-12-14T10:30:00Z
- Money Units: USD

## Original Request
Our holiday returns policy starts now. Orders delivered from November 15 to December 31 get 45 days for a full refund; other orders keep 30. Store credit for late returns gets a 10% bonus on the credit amount, after the label fee. And finance wants to see more of the refunds: the approval limit drops to $150. Everything else stays the same.

## Rules
- **R1** (ivy): Unused items returned within 30 days are eligible for a full refund (extended to 45 days for orders delivered between Nov 15 and Dec 31).
- **R2** (ivy): Items returned between 31 and 60 days are eligible for store credit or exchange. Late returns receiving store credit get a 10% bonus on the credit amount after the label fee is deducted.
- **R3** (ivy): Defective items within 1 year get a replacement first, then a refund if unavailable.
- **R4** (ivy): Final sale items are not eligible for return.
- **R5** (tomas): Halden error grants a free return label and shipping refund; otherwise, an $8 label fee applies.
- **R6** (tomas): Refunds are capped at the amount paid less any previously refunded amounts.
- **R7** (ivy): Incomplete returns or missing parts incur a 15% deduction.
- **R8** (ivy): Gift orders are eligible for store credit only.
- **R9** (ivy): Government-issued ID is required for certain return/verification processes.
- **R10** (tomas): Refunds exceeding $150 require approval in the #refund-approvals channel ($150 exact does not).
- **R11** (rosa): Tickets involving injury/safety, legal threats, open disputes, or >3 returns in 90 days must be escalated to a human.
- **R12** (ivy): Kits and bundled parts are prorated upon partial return.

## Defaults (Unanswered Gaps Marked Explicitly)
- **[DEFAULT] currency_unit**: cents — _Reason_: Standard API practice for monetary values to prevent floating-point rounding errors. (Confirm: true)
- **[DEFAULT] out_of_stock_exchange**: store_credit — _Reason_: If an exchange item is out of stock, default to issuing store credit and notifying the customer. (Confirm: true)
- **[DEFAULT] unmatched_email_handling**: escalate_to_human — _Reason_: Emails that do not match any order ID must be reviewed by support to prevent fraud. (Confirm: true)
- **[DEFAULT] api_retry_limit**: 3 — _Reason_: Standard retry count for handling transient 503 errors from helpdesk and payment tools. (Confirm: false)
- **[DEFAULT] holiday_window_basis**: delivery_date_to_return_request_date — _Reason_: Holiday 45-day window eligibility is measured from the delivery date to the return request date. (Confirm: true)
- **[DEFAULT] holiday_effective_scope**: orders_delivered_nov15_dec31 — _Reason_: Holiday return window applies to orders delivered from November 15 to December 31. (Confirm: false)

## Architectural Decisions
- **Environment Mode**: Run in test mode only. — _Reason_: Specified by IT lead Sam for safe deployment and testing.
- **Idempotency**: Include idempotency keys on every money call. — _Reason_: Prevent double-charging or duplicate refunds during webhook retries or transient 503 errors.
- **Communication Sign-off**: All automated communications must be signed off with 'Halden Trail Support'. — _Reason_: Specified by Ivy Chen to maintain consistent brand voice.
- **Success Metric**: Target at least 70% of routine tickets closed without human intervention with zero policy breaches. — _Reason_: Defined by Rosa Mendes for operational efficiency and compliance.
- **Holiday Policy & Lower Approval Limit**: Adopt holiday return window (45 days for deliveries Nov 15 - Dec 31, 10% bonus store credit for late returns after label fee) and lower finance refund approval limit to $150. — _Reason_: Requested by change request and agreed upon by finance and operations.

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
