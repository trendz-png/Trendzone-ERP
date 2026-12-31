# TrendzOne ERP — Production Hosting & Subdomain Plan

> **Proposed plan only.** No hosting has been purchased and no DNS records for `trendzcomfortz.in` have been modified.

## 1. Proposed Subdomain Structure
| Subdomain | Purpose |
| --- | --- |
| `www.trendzcomfortz.in` | Corporate website & approved public product catalogue (CMS-driven) |
| `erp.trendzcomfortz.in` | Internal ERP web portal (staff roles, MFA required for privileged users) |
| `portal.trendzcomfortz.in` | External portals (Customer, Supplier, Dealer, Distributor, Franchise) |
| `api.trendzcomfortz.in` | NestJS REST API (HTTPS only, CORS restricted to approved origins) |

## 2. Hosting Comparison (Indicative — Verify Current Provider Pricing Before Purchase)
| Option | Recommended Spec | Managed DB / S3 | Est. Monthly Cost (INR) | Suitability |
| --- | --- | --- | --- | --- |
| **GoDaddy Shared Hosting** | Shared PHP/cPanel | No Node 22 / PG18 / Redis | N/A | **Not compatible** with NestJS + Next.js + PostgreSQL + Redis |
| **Linux VPS (Docker)** | 4 vCPU, 8 GB RAM, 120 GB NVMe | Self-managed PG18 + MinIO/S3 | ₹2,500 – ₹4,500 | Good low-cost staging / early launch |
| **DigitalOcean Droplet + Managed PG** | 4 vCPU, 8 GB RAM + 2 GB Managed PG | Managed PostgreSQL + Spaces (S3) | ₹6,500 – ₹10,500 | Strong balance of simplicity & reliability |
| **AWS (ap-south-1 Mumbai)** | ECS/EC2 t3.medium–large + RDS PG + S3 + SES | Managed RDS, S3 (SSE), SES, CloudWatch | ₹12,000 – ₹22,000+ | Best enterprise SLA, India data residency, scaling |

## 3. Recommended Baseline for Launch
- **Region**: India (`ap-south-1` Mumbai or Bangalore equivalent) for low latency.
- **Compute**: 4 vCPU, 8 GB RAM, 120 GB SSD (separate staging 2 vCPU / 4 GB RAM).
- **Database**: Managed PostgreSQL 18 with automated daily snapshots + 30-day off-host retention.
- **Object Storage**: Private S3-compatible bucket with encryption at rest and public access blocked (for POs, QC photos, PODs, employee documents, payslips, CMS media).
- **TLS / HTTPS**: Let's Encrypt / cloud ACM certificates with HTTP→HTTPS redirect and HSTS.
- **Secrets**: Keep `MFA_ENCRYPTION_KEYS`, `DATABASE_URL`, `AWS_*`, and `SMTP_URL` in a secret manager, never in git or `.env` committed to source control.
