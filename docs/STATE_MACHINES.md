# State transitions
Friendship: PENDING -> ACCEPTED; decline/cancel/remove deletes row. Blocking is independent directional record and deletes friendship.
Duo: PENDING -> ACTIVE only when two distinct users accept; pending or active -> DISSOLVED. Expired invite swept and cannot be accepted. Active duo selection and availability are per user.
Proposal: VOTING -> MATCHED only with four interested votes; non-interested -> DECLINED; member cancellation -> CANCELLED; expiry -> EXPIRED; safety invalidation -> INVALIDATED. Match termination sets endedAt and closes matched chat.
Activity: PENDING -> ACTIVE when all accept; decline or cancel -> CANCELLED; owner completes ACTIVE -> COMPLETED; expiry -> EXPIRED. Owner reschedule resets invited participants to pending.
Job: PENDING -> RUNNING -> DONE or PENDING with backoff; repeated failure -> DEAD. Expired leases can be reclaimed.
