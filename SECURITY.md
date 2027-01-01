# Security policy

Use the offline edition or a disposable, independently configured test environment. Never test against someone else's deployment. Do not publish live URLs, credentials, personal records or vulnerability details affecting a private deployment in a public issue. Report sensitive findings privately using the repository's private vulnerability reporting feature if available, or request a private reporting channel without including details in a public issue.

The source does not include production credentials, live data or production configuration. Browser storage and test fixtures use distinct Community Edition namespaces. Cloud integrations are experimental; row-level security, email verification, OAuth configuration, network controls, backups and restoration must be validated independently for each deployment before real data is used. See `docs/SELF_HOSTING.md`.
