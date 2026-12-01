MVP 0: Foundation (about 3-4 days)

Goal: everything runs with one command.

Monorepo with /frontend, /backend, /ai-service
Docker Compose with postgres, redis, backend, frontend and ai-service
Health-check endpoint on each service
CLAUDE.md, the PRD in docs/, and GitHub Actions for lint and tests

Done when: docker compose up starts everything and the frontend can call the backend.

MVP 1: Data core and admin basics (about 1-2 weeks)

Goal: a working admin app with realistic data.

Prisma schema for users, customers, products, categories, orders, order_items and payments
Auth with register, login, JWT and role middleware for Super Admin, Store Admin and Analyst
Product and order CRUD plus a customer list
Seed script: synthetic data, or Online Retail II, with 12-24 months of orders and some deliberately churned customers

Done when: you can log in as an admin, browse products, customers and orders, and the database holds thousands of realistic orders.

Why this comes first: everything after it depends on the seed data being good.

MVP 2: Analytics and customer intelligence (about 2 weeks)

Goal: the BI dashboard, with no ML yet.

KPI cards: revenue, orders, customers, AOV, repeat purchase rate
Revenue trends and top products, with date-range filters
RFM segmentation with 1-5 scoring and segment labels
Cohort retention heatmap
Historical CLV
Redis caching for the heavy aggregation queries

Done when: every dashboard number comes from SQL on the real tables, and you can explain each query.

This is a strong stopping point for a portfolio: it already shows SQL, BI and full-stack skills.

MVP 3: Churn prediction (about 1-2 weeks)

Goal: the first ML feature, working end to end.

Feature engineering with a time-based train/test split to avoid target leakage
XGBoost churn model in FastAPI, evaluated with precision, recall, F1 and ROC-AUC
Joblib model versioning and a model_versions table
Express proxies the prediction call (/api/ml/churn/...)
A churn-risk column on the customer list, a filter, and a top-contributing-factors panel

Done when: the customer table shows risk categories and you can defend your evaluation numbers.

MVP 4: Storefront and campaigns (about 2 weeks)

Goal: a live shop that generates new data, plus a way to act on the insights.

Customer-facing catalog, cart, coupon validation and checkout
Cart and checkout events, which give you conversion and abandonment metrics
Returns flow and return-rate analytics
Coupons, campaigns, segment targeting and campaign performance
Rule-based campaign suggestions, such as "Win back high-value at-risk customers". Label them as rule-based, not validated uplift, as your PRD requires.

Done when: a customer can buy something and the purchase shows up in the dashboards.

MVP 5: Recommendations and forecasting (about 2 weeks)

Goal: the rest of the ML layer.

Popularity baseline, then item-based collaborative filtering, evaluated with Precision@K
Recommendations on customer pages
Sales forecast with a moving-average baseline first, then XGBoost, compared on MAE and RMSE

Done when: each model beats its simple baseline, or you can honestly report that it doesn't.

MVP 6: AI assistant and hardening (about 2 weeks)

Goal: natural-language analytics, safely.

Backend-defined analytics tools or SQL templates, never raw LLM-written SQL
RBAC-aware answers, with "I don't have that data" when it applies
Rate limiting, audit logs, test coverage on critical flows, and API and setup docscd 