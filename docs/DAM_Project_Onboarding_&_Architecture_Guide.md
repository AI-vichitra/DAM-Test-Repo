# DAM Platform — New Joiner Onboarding, Architecture & Work Tracking Guide

**Organization:** CogCulture Agency  
**Project Name:** Folder (DAM Platform)  
**Document Type:** Internal Engineering Guide  
**Version:** 1.0  
**Date:** June 2025  
**Classification:** Internal – Confidential  

---

> **How to use this document**
> This is the single source of truth for anyone joining the DAM project. It covers what the product is, why it exists, the full technical architecture, the data model, the client hierarchy we are building, what has been completed, what is broken, and what work is coming next. Read it end to end on your first day, then use it as a reference when you need to understand any part of the system.

---

## Table of Contents

1. [What is this project?](#1-what-is-this-project)
2. [Why we are building it](#2-why-we-are-building-it)
3. [Tech stack](#3-tech-stack)
4. [Project directory structure](#4-project-directory-structure)
5. [Current data architecture](#5-current-data-architecture)
6. [The new client hierarchy we are designing](#6-the-new-client-hierarchy-we-are-designing)
7. [Database schema — 21 tables explained](#7-database-schema--21-tables-explained)
8. [Role and permission system](#8-role-and-permission-system)
9. [Storage backends](#9-storage-backends)
10. [File ingestion pipeline](#10-file-ingestion-pipeline)
11. [Nomenclature governance system](#11-nomenclature-governance-system)
12. [Key API endpoints](#12-key-api-endpoints)
13. [Frontend pages map](#13-frontend-pages-map)
14. [Work tracking — what is done and what is remaining](#14-work-tracking--what-is-done-and-what-is-remaining)
15. [Known bugs and security issues](#15-known-bugs-and-security-issues)
16. [How to run the project locally](#16-how-to-run-the-project-locally)
17. [Environment variables reference](#17-environment-variables-reference)
18. [Future roadmap and scope](#18-future-roadmap-and-scope)

---

## 1. What is this project?

**"Folder"** is CogCulture Agency's internal **Digital Asset Management (DAM)** platform. It is an open-source, self-hostable alternative to Google Drive, Bynder, or Brandfolder — purpose-built for a creative agency that manages digital assets, documents, and creative deliverables for multiple enterprise clients.

The platform has two surfaces:

| Surface | Who uses it | Purpose |
|---|---|---|
| **DAM Portal** | Admins, Dept Heads, Team Leads, Members | Upload, organize, find, preview, share, and govern digital assets |
| **Superadmin Portal** | CogCulture management | Approve new organizations, manage platform tenants, control feature flags |

It is currently deployed and in active use. The codebase is at a mature stage for core file management. The team is now designing the next phase: a proper multi-client hierarchy system.

---

## 2. Why we are building it

### The core business problem

CogCulture works with multiple large enterprise clients simultaneously (e.g., Tata Group, DLF Group, Samsung India). Each client has multiple sub-brands or business units. Each sub-brand has multiple active campaigns running in parallel. Each campaign generates hundreds of files — briefs, WIP drafts, review copies, final deliverables.

Before this platform, all of this was stored in Google Drive with no structure, no naming enforcement, and no access control. The result was:

- Files lost because nobody could find them
- Duplicate assets stored everywhere (inflating storage costs)
- Wrong file versions sent to clients
- No audit trail of who accessed or changed what
- Zero governance — anyone could rename, delete, or move anything

### What this platform solves

1. **Storage fragmentation** — one single DAM where all client assets live
2. **Naming chaos** — automated file naming rules enforced at upload time
3. **Duplicate storage waste** — MD5 hash deduplication prevents identical files from being stored twice
4. **Shallow search** — keyword search plus AI vector/semantic search inside document content
5. **Access control chaos** — role-based permissions per department, per user, per file operation
6. **No audit trail** — every permission change and pipeline event is logged immutably

---

## 3. Tech stack

| Layer | Technology | Why |
|---|---|---|
| **Framework** | Nuxt 3 (Vue 3) | Full-stack, server + client in one repo |
| **Backend engine** | Nitro (Nuxt's server) | File-based API routing, edge-compatible |
| **Database (prod)** | PostgreSQL via Supabase | Scalable relational DB with Drizzle ORM |
| **Database (dev/local)** | SQLite via NuxtHub | Zero-config local development |
| **ORM** | Drizzle ORM | Type-safe SQL, migration support |
| **Styling** | TailwindCSS v4 + Nuxt UI 3 | Rapid UI development |
| **Auth** | nuxt-auth-utils | Google OAuth + GitHub OAuth |
| **Local storage** | Local disk / Cloudflare Blob | Files stored in `local dam storage/` |
| **Cloud storage** | AWS S3, Cloudflare R2, GCS | BYOS (Bring Your Own Storage) |
| **Drive integration** | Google Drive OAuth | Native Drive file hosting |
| **Vector search** | Pinecone | Semantic search inside document content |
| **AI tagging** | Anthropic Claude (claude-3-haiku) | Auto-tag files on upload |
| **Email** | Nodemailer + raw SMTP | Share invitations, org invites |
| **Deployment** | Node.js local / Docker / GCP | Current: local; Planned: GCP |
| **Language** | TypeScript (frontend + backend) + Python (RAG pipeline) | Type safety |

---

## 4. Project directory structure

```
DAM-Test-Repo/
│
├── app/                        ← All Vue/Nuxt frontend code
│   ├── pages/                  ← Route-based pages (Nuxt file routing)
│   │   ├── [bucket]/           ← Main file browser (dynamic bucket route)
│   │   ├── admin/              ← Admin portal pages
│   │   ├── dept-head/          ← Department Head pages
│   │   ├── superadmin/         ← Superadmin portal (separate session)
│   │   ├── auth/               ← Login, signup, invite flows
│   │   └── gdrive/             ← Google Drive setup pages
│   ├── components/             ← Reusable Vue components
│   ├── composables/            ← Vue 3 composables (shared state/logic)
│   ├── layouts/                ← Page layout wrappers
│   └── middleware/             ← Route guards (auth.global.ts)
│
├── server/                     ← All Nitro backend server code
│   ├── api/                    ← REST API endpoints (file-based routing)
│   │   ├── admin/              ← Admin-only APIs
│   │   ├── auth/               ← Auth and OAuth APIs
│   │   ├── files/              ← Core file operations
│   │   ├── folder/             ← Folder CRUD
│   │   ├── folder-requests/    ← Folder approval workflow
│   │   ├── gdrive/             ← Google Drive integration
│   │   ├── nomenclature/       ← Naming convention APIs
│   │   ├── organizations/      ← Org management
│   │   ├── search/             ← Keyword + semantic search
│   │   ├── storage/            ← BYOS credential management
│   │   └── superadmin/         ← Superadmin portal APIs
│   ├── database/
│   │   ├── schema.ts           ← Drizzle ORM schema (21 tables)
│   │   └── migrations/         ← Auto-generated SQL migration files
│   ├── routes/                 ← File preview, public asset, upload stream routes
│   └── utils/                  ← All server-side services and utilities
│
├── shared/                     ← Code shared between frontend and backend
│   ├── types/                  ← TypeScript type definitions
│   ├── constants/              ← Roles, department constants
│   └── utils/                  ← Shared business logic
│
├── docs/
│   └── brd/                    ← Business Requirements Document (46-page PDF)
│
├── tests/                      ← Unit + contract tests (Node --test runner)
├── scripts/                    ← DevOps, migration, and inspection scripts
├── nuxt.config.ts              ← Main Nuxt configuration
└── .env.example                ← Environment variable reference
```

---

## 5. Current data architecture

### How the system is structured today

```
SUPERADMIN (platform owner — CogCulture management)
    └── ORGANIZATION (each client company = one org)
            ├── DEPARTMENTS (teams inside the org)
            │       └── SUB-DEPARTMENTS (nested teams)
            └── BUCKET ("org" — one virtual bucket per org)
                    └── FILE TREE (adjacency list in files table)
                            ├── Folders (type = "folder")
                            └── Files (images, docs, videos, etc.)
```

### Key architectural concepts

**1. Everything is an org**
Every client, every workspace, every isolated environment is an `organization`. All data — files, users, departments, permissions — carries an `organization_id`. No query ever runs without that filter. This is how tenant isolation works.

**2. One bucket per org, always named "org"**
There is exactly one `buckets` record per organization with `name = "org"`. It is not an S3 bucket. It is a virtual root label that ties all the files in that org's tree together.

**3. Files and folders share the same table**
Both files and folders live in the `files` table. A folder is just a row with `type = "folder"`. The tree is an adjacency list: every row has a `parent_id` pointing to its parent folder's `id`, or the string literal `"root"` for top-level items.

**4. department_id is resolved automatically, never set manually**
When a file is uploaded into a folder, the system walks up the `parent_id` chain until it finds a folder that matches a department's `folder_id`. That department's `id` becomes the file's `department_id`. Users never choose a department during upload — it is inferred from folder position.

**5. Two paths per file**

| Field | Meaning | Example |
|---|---|---|
| `path` | Logical DAM path (what users see) | `org/Marketing/Campaign_A/banner.jpg` |
| `storage_path` | Physical storage key (where bits live) | Same, or different if file is a deduplicated copy |

---

## 6. The new client hierarchy we are designing

### Context

CogCulture manages work for large enterprise clients. Each client may have multiple sub-brands or business units. Each sub-brand has multiple active campaigns. Each campaign goes through a defined lifecycle from brief to final delivery.

The old folder structure had no standard. Every admin organized differently. The new design creates a universal, enforced 4-tier hierarchy.

### The 4-Tier Hierarchy

```
ORG ROOT (CogCulture DAM)
│
├── _AGENCY/                              ← TIER 0: CogCulture's own assets
│     ├── Brand_Assets/
│     ├── Proposal_Templates/
│     ├── Stock_Library/
│     └── Training_Resources/
│
├── CLIENTS/                              ← TIER 1: Active client organizations
│     │
│     ├── Tata_Group/                     ← TIER 2: Parent company
│     │     │                                 metadata: { sector: "Conglomerate" }
│     │     ├── _Holding/                 ← Group-wide assets
│     │     │     ├── 00_Account/
│     │     │     └── 01_Brand_Guidelines/
│     │     │
│     │     ├── TCS/                      ← TIER 3: Sub-company / Business unit
│     │     │     ├── 00_Account/
│     │     │     ├── 01_Brand_Assets/
│     │     │     ├── 02_Strategy/
│     │     │     ├── 03_Campaigns/       ← TIER 4: Campaign / Project
│     │     │     │     ├── 2024_Q1_Digital_Transformation/
│     │     │     │     │     ├── 01_Brief/
│     │     │     │     │     ├── 02_Research_References/
│     │     │     │     │     ├── 03_WIP/
│     │     │     │     │     ├── 04_Internal_Review/
│     │     │     │     │     ├── 05_Client_Review/
│     │     │     │     │     ├── 06_Finals/
│     │     │     │     │     └── 07_Archive/
│     │     │     │     └── 2024_Q2_Campus_Hiring/
│     │     │     ├── 04_Social_Media/
│     │     │     │     ├── Instagram/
│     │     │     │     │     ├── 2024_Q1/
│     │     │     │     │     └── _Templates/
│     │     │     │     ├── LinkedIn/
│     │     │     │     └── YouTube/
│     │     │     ├── 06_Reports/
│     │     │     └── 99_Archive/
│     │     │
│     │     ├── Titan/
│     │     ├── Taj_Hotels/
│     │     └── Sonata/
│     │
│     ├── DLF_Group/                      ← Real Estate client
│     │     ├── _Holding/
│     │     ├── DLF_Residential/
│     │     ├── DLF_Commercial/
│     │     └── DLF_Cyber_City/
│     │
│     └── Samsung_India/                  ← Electronics client
│           ├── _Holding/
│           ├── Mobile_Division/
│           └── Home_Appliances/
│
├── PROSPECTS/                            ← Pitches and proposals (not yet clients)
│     ├── Real_Estate_Sector/
│     ├── Electronics_Sector/
│     └── B2B_Sector/
│
└── OPERATIONS/                           ← CogCulture internal ops
      ├── Finance/
      ├── HR/
      └── Legal/
```

### Design rules — never break these

| Rule | Correct | Wrong |
|---|---|---|
| Max depth: 5 levels root-to-file | `root → CLIENTS → Tata → TCS → 03_Campaigns → 2024_Q1 → Finals → file` | 8+ levels deep |
| Sector is metadata, never a folder | `CLIENTS/DLF/` + tag `sector=real_estate` | `CLIENTS/RealEstate/DLF/` |
| Same skeleton for every sub-company | `00_Account` through `99_Archive` always present | Each sub-company different |
| Year-first campaign naming | `2024_Q1_Product_Launch` | `Product_Launch_Final_v2` |
| WIP files never in Finals | Lifecycle stages enforced | Random mixing |
| Never delete, always archive | `contractStatus: "inactive"` + soft delete | Hard delete |
| Shared assets at Holding level | Group logo in `_Holding/01_Brand_Guidelines/` | Duplicated in every sub-company |

### How sector/vertical is handled

Sector is stored as metadata on the client record, not as a folder path. This means:
- Godrej Group, which spans real estate, FMCG, and electronics, gets `sector: "Conglomerate"` with `secondarySectors: ["Real_Estate", "FMCG", "Electronics"]`
- The file browser sidebar lets you filter by sector using the existing `filters[tags]` facet search
- A client that spans two sectors never gets duplicated — it lives in one place with multiple tags

### What happens when a prospect becomes a client

Pitches are stored under `PROSPECTS/Real_Estate_Sector/Emaar_Pitch_2024/`. When the pitch is won:
1. Admin clicks "Promote to Client"
2. System creates `CLIENTS/Emaar/` with the full 00–99 skeleton
3. Pitch files are moved from PROSPECTS to `CLIENTS/Emaar/00_Account/`
4. PROSPECTS entry is soft-deleted

This maps to the existing `move.post.ts` API + a new one-click UI action to be built.

---

## 7. Database schema — 21 tables explained

The schema uses PostgreSQL (Supabase) with Drizzle ORM. All tables carry `organization_id` for tenant isolation.

### Domain 1: Multi-tenancy (3 tables)

| Table | Purpose |
|---|---|
| `organizations` | Each client company. Has `org_type` (s3/gdrive/byos) and feature flags JSON |
| `organization_requests` | Super Admin approval queue for new org signups |
| `org_gdrive_rules` | Governance flags for Google Drive backed orgs |

### Domain 2: Users and RBAC (7 tables)

| Table | Purpose |
|---|---|
| `users` | All user accounts. Stores role, departmentId, approvalStatus |
| `user_organizations` | Maps users to orgs (a user can belong to multiple orgs) |
| `org_departments` | Hierarchical departments. Self-referencing via `parent_id` |
| `user_department_access` | Explicit many-to-many dept access grants |
| `dept_invites` | Tokenized invite links per department |
| `org_permissions` | Role-level permission rules per dept or globally |
| `user_permission_overrides` | Per-user overrides using nullable tristate (true/false/null) |

### Domain 3: Files and folders (2 tables)

| Table | Purpose |
|---|---|
| `files` | The core table. Both files AND folders. Adjacency list via `parent_id` |
| `folder_requests` | Workflow for team members requesting folder creation |

### Domain 4: Storage (3 tables)

| Table | Purpose |
|---|---|
| `buckets` | Virtual bucket containers — one per org, always named "org" |
| `byos_storage_configs` | Credentials for AWS S3, Cloudflare R2, GCS |
| `gdrive_folders` | OAuth tokens and linked Google Drive folder IDs |

### Domain 5: Collaboration and governance (4 tables)

| Table | Purpose |
|---|---|
| `favorites` | User-starred files |
| `shared` | Internal sharing between users (viewer/editor roles) |
| `nomenclatures` | Per-department file naming templates |
| `website` | Maps a folder to a public subdomain for publishing |

### Domain 6: Audit (2 tables)

| Table | Purpose |
|---|---|
| `permission_audit_logs` | Immutable log of every permission change |
| `pipeline_audit_logs` | Every file ingestion stage (upload, processing, RAG) |

### Key architectural rules in the schema

1. **Soft deletes** — files are never hard deleted. `deleted_at` is set to move them to trash
2. **Adjacency list tree** — `files.parent_id` points to parent folder's `id`, or the string `"root"`
3. **Tri-state permissions** — `user_permission_overrides` uses nullable booleans: `true` = grant, `false` = deny, `null` = inherit from role
4. **Deduplication** — `files.md5` stores the hash. If a new upload matches an existing hash, the new record points to the same `storage_path`. Two DB rows, one file on disk

---

## 8. Role and permission system

### Role hierarchy (highest to lowest)

```
admin       (level 5)  — full access to everything in the org
dept_head   (level 4)  — manages their own department
team_lead   (level 3)  — can request folders, upload, broader access
team_member (level 2)  — upload and view based on org rules
guest/intern(level 1)  — read-only or limited
```

### Permission keys

Every action in the system maps to one of these keys:
`canView`, `canDownload`, `canUpload`, `canCreateFolder`, `canRename`, `canDelete`, `canShare`, `canEditMetadata`, `canUseRag`

### Resolution order (how the system decides if you can do something)

```
1. user_permission_overrides  — per-user (most specific)
        individual: true  → GRANTED immediately
        individual: false → DENIED immediately
        individual: null  → check next layer

2. org_permissions (dept-level role rule)
        departmentRole value → use it

3. org_permissions (global role rule)
        globalRole value → use it

4. If all null → default to true (allow)
```

### Department access

A user's accessible departments are computed when they log in:
- `admin` → all departments
- `allDepartmentAccess override = true` → all departments
- Otherwise → `[user.departmentId] + all entries in user_department_access`

---

## 9. Storage backends

Three storage modes. The `org_type` on the organization record determines which one is active.

### Mode 1: Local / S3 (default)

Files stored on local disk at `local dam storage/` or Cloudflare Blob in production. Supports HTTP 206 range streaming for video and audio. All paths follow the pattern:
```
local dam storage/org/CLIENTS/Tata_Group/TCS/03_Campaigns/2024_Q1/Finals/banner.jpg
```

### Mode 2: Google Drive

Files physically live in Google Drive. The DAM stores Google Drive file IDs in `files.storage_path`. Served via proxy download through `/api/gdrive/download/[id]`. The `gdrive_folders` table holds OAuth tokens per org.

### Mode 3: BYOS (Bring Your Own Storage)

Organizations connect their own AWS S3, Cloudflare R2, or GCS bucket. The server generates presigned PUT URLs — the browser uploads directly to the client's bucket. The file never passes through this server. `byos_storage_configs` holds credentials. This is the zero-storage-markup differentiator.

---

## 10. File ingestion pipeline

Every uploaded file goes through a 4-stage background pipeline.

```
Stage 0: Upload received
    → File saved to disk / storage
    → DB record created with processingStatus = "pending_processing"
    → Audit log written (stage_0: upload_received)
    → Job pushed to ingestion queue

Stage 1: Job queued
    → ingestionQueue picks up the job
    → Audit log written (stage_1: ingestion_enqueued)

Stage 2: Metadata extraction (executeFileIngestion)
    → Magic byte detection (not just extension — reads binary header)
    → Dispatches to category processor:
        imageProcessor   → EXIF, dimensions, color mode
        videoProcessor   → codec, bitrate, duration, framerate
        audioProcessor   → audio codec, duration, sample rate
        documentProcessor→ PDF/DOCX/XLSX/PPTX text extraction
        designProcessor  → Figma/InDesign/Sketch metadata
    → processingStatus → "processed"
    → Audit log written (stage_2: metadata_extracted)

Stage 3: AI auto-tagging (generateAiAutoTags)
    → Heuristic tags from filename, MIME type, EXIF data
    → Optional: Anthropic Claude claude-3-haiku tags (if API key set)
    → Up to 15 tags saved to files.tags

Stage 4: Vector indexing (RAG — optional, on demand)
    → Python pipeline converts PDF/DOCX/XLSX/PPTX to Markdown chunks
    → Chunks embedded and stored in Pinecone
    → Enables semantic search inside document content
    → Audit log written (stage_3/4: vector_indexed, ingestion_completed)
```

---

## 11. Nomenclature governance system

Each department can have a naming template stored in the `nomenclatures` table. Example:
```
Template:  Client_Campaign_AssetType_Version_Date_Status
Segments:
  Client:    allowedValues: ["TCS"]
  Campaign:  allowedValues: ["Q1-2024", "Q2-2024", "Campus-Hiring"]
  AssetType: allowedValues: ["Instagram", "LinkedIn", "Banner", "Video", "Brochure"]
  Version:   free text (v1, v2, etc.)
  Date:      free text (YYYY-MM-DD format)
  Status:    allowedValues: ["Draft", "Review", "Final", "Approved"]
```

When a file is uploaded:
1. `evaluateUploadGovernance()` checks if the filename matches the template
2. If enforcement is on and name does not match → 422 error, upload blocked
3. If collision (same name exists) → `resolveFileCollision()` auto-renames to `filename (1).ext`, `filename (2).ext`

The same logic applies to folder names via `requireValidFolderName()`.

---

## 12. Key API endpoints

### File operations

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/files/list/[bucket]/[id]` | List files in a folder |
| POST | `/api/files/[bucket]/local-upload` | Upload a file (streamed) |
| POST | `/api/files/[bucket]/delete` | Soft-delete files |
| POST | `/api/files/[bucket]/rename` | Rename a file or folder |
| POST | `/api/files/[bucket]/move` | Move to a different folder |
| POST | `/api/files/[bucket]/copy` | Copy a file |
| POST | `/api/files/[bucket]/share` | Share with another user |
| GET | `/api/files/[bucket]/download/[id]` | Download a file |
| POST | `/api/files/[bucket]/rag-batch` | Trigger RAG processing |

### Folder operations

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/folder/[bucket]/[id]` | Create a folder (or file) |
| GET | `/api/folder/[bucket]/[id]` | Get folder info |
| POST | `/api/folder-requests` | Submit folder creation request |
| POST | `/api/folder-requests/[id]` | Approve or reject request |

### Organization and admin

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/organizations/settings` | Get org settings + departments + permissions |
| POST | `/api/organizations/create` | Create a new organization |
| GET | `/api/admin/users` | List all org users |
| POST | `/api/admin/users/[id]` | Approve / reject / remove a user |
| POST | `/api/admin/departments/[id]/invite` | Send dept invite |
| GET | `/api/nomenclature/[dept]` | Get dept nomenclature |
| PUT | `/api/nomenclature/[dept]` | Save dept nomenclature |

### Search

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/files/[bucket]/search` | Keyword search |
| GET | `/api/search/smart` | Semantic vector search (Pinecone) |

---

## 13. Frontend pages map

| URL | Role | Purpose |
|---|---|---|
| `/auth/signin` | Everyone | Google / GitHub login |
| `/auth/complete-profile` | New users | Set name, pick org, pick dept |
| `/auth/select-storage` | Org creator | Choose S3 / Drive / BYOS |
| `/auth/pending` | New users | Wait for admin approval |
| `/auth/invite/[token]` | Invited users | Accept org invite |
| `/[bucket]/[...id]` | All users | Main file browser |
| `/[bucket]/favorites` | All users | Starred files |
| `/[bucket]/recent` | All users | Recently modified |
| `/[bucket]/shared` | All users | Shared with me |
| `/[bucket]/trash` | All users | Soft-deleted files |
| `/admin/` | Admin, Dept Head | Approve users, folder requests |
| `/admin/departments` | Admin | Create and manage departments |
| `/admin/nomenclature` | Admin | Configure naming templates |
| `/admin/access-control` | Admin | Set per-role permissions |
| `/admin/gdrive-setup` | Admin | Link Google Drive org |
| `/admin/template-folders` | Admin | Create template folder structures |
| `/admin/dlq` | Admin | Dead-letter queue (failed ingestion) |
| `/dept-head/` | Dept Head | Department management |
| `/dept-head/permissions` | Dept Head | Set team member permissions |
| `/superadmin/` | Super Admin | Platform-wide admin dashboard |
| `/superadmin/org-requests` | Super Admin | Approve new org signups |
| `/superadmin/organizations` | Super Admin | Manage all orgs |
| `/superadmin/users` | Super Admin | Manage all platform users |

---

## 14. Work tracking — what is done and what is remaining

### ✅ COMPLETED (working in production)

#### Core infrastructure
- [x] Multi-tenant organization system with approval workflow
- [x] 21-table PostgreSQL schema with Drizzle ORM
- [x] Dual deployment: SQLite (local/Cloudflare) + PostgreSQL (GCP/Supabase)
- [x] Docker + GCP deployment pipeline
- [x] Health check endpoint

#### Authentication and RBAC
- [x] Google OAuth + GitHub OAuth login
- [x] Complete role hierarchy (admin → dept_head → team_lead → team_member → guest)
- [x] Tri-state permission resolution
- [x] Department invitation system with tokenized links + email
- [x] User approval workflow (pending → active → rejected)
- [x] Superadmin portal (separate session, env-based login)
- [x] Organization suspension

#### File and folder management
- [x] Single file upload, multi-file upload, drag and drop
- [x] Chunked/multipart large file upload (up to 5 GB)
- [x] Directory upload (preserving nested folder structure)
- [x] Folder creation with dept head approval workflow
- [x] Rename, move, copy, delete (soft delete with trash)
- [x] Restore from trash
- [x] Favorites
- [x] Internal sharing (viewer/editor) + email notification
- [x] File metadata viewing (EXIF, dimensions, etc.)
- [x] Custom metadata key-value editing
- [x] File preview: images, PDFs, DOCX, XLSX, PPTX
- [x] Download (single + zip)
- [x] Publish folder as website
- [x] Visibility toggle (public / private / inherit)

#### Storage system
- [x] Local disk storage with HTTP 206 range streaming
- [x] Google Drive OAuth integration (browse, upload, rename, delete, move)
- [x] BYOS: AWS S3 presigned URL upload
- [x] BYOS: Cloudflare R2 presigned URL upload
- [x] BYOS: Google Cloud Storage presigned URL upload

#### AI and intelligence
- [x] Magic byte file type detection
- [x] Image/video/audio/document/design metadata extraction pipeline
- [x] AI auto-tagging (heuristic + optional Claude)
- [x] Keyword search
- [x] Semantic/vector search via Pinecone
- [x] RAG batch processing for documents (Python pipeline)
- [x] RAG progress tracking modal
- [x] Dead-letter queue for failed ingestion jobs

#### Governance and nomenclature
- [x] Per-department file naming templates
- [x] Pre-upload nomenclature validation (server-side enforcement)
- [x] Folder naming template enforcement
- [x] File collision auto-resolution
- [x] Google Drive governance rules

#### Email
- [x] Share invitation emails
- [x] Org invite emails

#### Tests
- [x] 40+ test files covering access control, nomenclature, file collision, upload dispatch, folder policies, GCP deployment, RAG pipeline, Google OAuth

---

### 🔴 NOT STARTED — Planned next work

#### Phase 1: Client Hierarchy System (highest priority — this is what we discussed)

| Task | Description | Complexity |
|---|---|---|
| Add `tier` field to `org_departments` | `"organization" \| "sub_company" \| "campaign" \| "section"` | Low |
| Add `customMetadata` JSON to `org_departments` | Store `sector`, `contractStatus`, `accountManager`, `secondarySectors` | Low |
| Update Admin → Departments page to 3-tier tree view | Show Division > Department > POD hierarchy instead of flat list | Medium |
| "Create Client" wizard | Multi-step: company name + sector + sub-companies → auto-creates folder skeleton | High |
| "Add Campaign" button | Creates `01_Brief` through `07_Archive` lifecycle structure inside a sub-company | Medium |
| "Promote Prospect to Client" action | Moves folder from PROSPECTS → CLIENTS, creates full skeleton | Medium |
| Sector filter in file browser sidebar | Filter by `sector` metadata tag across all clients | Medium |
| `contractStatus` active/inactive toggle | Filter out inactive clients from default view | Low |
| Account manager assignment | Assign a CogCulture user as account manager per client | Low |

#### Phase 2: Asset Versioning and Check-Out Locking

| Task | Description | Complexity |
|---|---|---|
| `file_versions` table | Schema to store version history per file | Medium |
| "Upload new version" action | Replace current file with new binary, keep old in history | Medium |
| Version history UI panel | Show all versions of a file, allow rollback | Medium |
| Check-out locking | Prevent two users editing the same file simultaneously | High |

#### Phase 3: External Guest / Expiring Share Links

| Task | Description | Complexity |
|---|---|---|
| Expiring share links | Generate a time-limited URL for external access | Medium |
| Password-protected links | Optional password on share links | Medium |
| Branded external portal | Stripped-down view for external contractors and clients | High |
| Download bandwidth metrics | Track how often shared assets are downloaded | Low |

#### Phase 4: Roadmap Features

| Task | Description | Complexity |
|---|---|---|
| Background video transcoding (FFmpeg) | Auto-generate 720p/480p proxy renditions on ingest | Very High |
| Automated virus scanning (ClamAV) | Scan uploaded files before making them available | High |
| Licensing and rights expiry engine | License type metadata + expiry alerts | Medium |
| Brand compliance approval workflow | Asset-level approval (pending → approved → published) | High |
| SMTP config via admin UI | Currently env-only; build a settings UI | Low |

---

### 🟡 KNOWN BUGS — Must fix before release

These are documented in `codebase_audit_report.md`. Priority order:

#### Critical (fix immediately)

| Bug | Location | Impact |
|---|---|---|
| Invite hijacking — no email verification on token claim | `server/api/auth/invite/[token].post.ts` | Any user can claim an admin invite link, privilege escalation |
| Cross-org admin bypass — orgId not checked in file mutations | `server/utils/db.ts`, `permission.ts` | Admin of Org A can modify Org B's files |
| Wrong Claude model identifier breaks all RAG | `server/utils/rag_parsers/processor.py` | `claude-sonnet-4-6` does not exist — RAG fails completely |

#### High

| Bug | Location | Impact |
|---|---|---|
| Fake storage connectors (OneDrive, SharePoint, Box, Dropbox) | `app/pages/auth/select-storage.vue` | Clicking "Connect" does nothing; org type gets saved wrongly, all uploads fail |
| PPTX visual extraction fails on Linux/Docker | `server/utils/rag_parsers/parse_pptx_v3.py` | Uses Windows COM API; fails silently on GCP |
| Audio ingestion is a stub | `server/utils/rag_parsers/parse_audio.py` | MP3/M4A files produce empty RAG artifacts |
| `hubBlob()` crash on GCP Node runtime | `server/api/files/[bucket]/rag-batch.post.ts` | Cloudflare global not available on GCP |

#### Medium

| Bug | Location | Impact |
|---|---|---|
| Hardcoded Pinecone API key in script | `scripts/inspect-pinecone.mjs` | Key exposed if repo shared or pushed public |
| Google OAuth redirect set to localhost | `.env` | OAuth fails on production deployment |
| Publish domain input is ignored | `Publish.vue`, `publish.post.ts` | Custom domain input discarded, never saved |
| Published asset has no "Copy Link" button | `Publish.vue` | User cannot find the public URL after publishing |

#### Low / Polish

| Bug | Location | Impact |
|---|---|---|
| DLQ page just redirects to `/admin` | `app/pages/admin/dlq.vue` | No dedicated dead-letter queue interface |
| Access Control page redirects to settings | `app/pages/admin/access-control.vue` | Stub page |

---

## 15. Known bugs and security issues

See section 14 (Known Bugs) above for the complete list. The three critical security issues must be fixed before this platform is used with real client data:

1. **Invite hijacking** — patch `server/api/auth/invite/[token].post.ts` to verify `invite.email === user.email`
2. **Cross-org file mutation** — patch `db.ts ensureFile()` to always pass `orgId`
3. **Wrong Claude model** — change `"claude-sonnet-4-6"` to `"claude-3-5-sonnet-20241022"` in all Python parsers

---

## 16. How to run the project locally

### Prerequisites
- Node.js 20+
- Python 3.10+ (for RAG pipeline)
- Google Cloud account (for OAuth)
- Pinecone account (optional, for semantic search)
- Anthropic API key (optional, for AI tagging)

### Setup

```bash
# 1. Install dependencies
npm install

# 2. Copy env file and fill in required values
cp .env.example .env

# 3. Run database migrations
npm run db:migrate

# 4. Start the dev server with local storage
npm run dev:local
```

App starts at `http://localhost:3000`.

### First-time setup flow

1. Go to `http://localhost:3000` → redirected to `/auth/signin`
2. Sign in with Google or GitHub
3. First user is prompted to create an organization (choose storage type)
4. Go to `http://localhost:3000/superadmin/login` and log in with the env superadmin credentials
5. Approve the organization request at `/superadmin/org-requests`
6. Return to the main portal — you are now the admin of the org

### Running the RAG pipeline

```bash
# Install Python dependencies
cd server/utils/rag_parsers
pip install -r requirements.txt

# The pipeline is triggered automatically on file upload
# Or manually via the RAG batch endpoint
```

---

## 17. Environment variables reference

```env
# Session encryption (required)
NUXT_SESSION_PASSWORD=          # 32+ characters

# Superadmin portal credentials (required)
SUPERADMIN_EMAIL=superadmin@dam.local
SUPERADMIN_PASSWORD=SuperAdmin@12345
SUPERADMIN_SESSION_PASSWORD=    # 32+ characters

# Google OAuth (required for login)
NUXT_OAUTH_GOOGLE_CLIENT_ID=
NUXT_OAUTH_GOOGLE_CLIENT_SECRET=
NUXT_OAUTH_GOOGLE_REDIRECT_URL= # e.g. http://localhost:3000/api/auth/google

# GitHub OAuth (optional)
NUXT_OAUTH_GITHUB_CLIENT_ID=
NUXT_OAUTH_GITHUB_CLIENT_SECRET=

# AI features (optional)
ANTHROPIC_API_KEY=              # Enables Claude AI tagging (claude-3-haiku)
PINECONE_API_KEY=               # Enables semantic vector search
PINECONE_INDEX_HOST=            # Your Pinecone index URL
PINECONE_EMBED_MODEL=llama-text-embed-v2

# RAG pipeline (optional)
RAG_USE_BATCH=false
RAG_PROCESS_TIMEOUT_MS=720000  # 12 minutes default
PYTHON_CMD=python

# Local storage (optional override)
LOCAL_DAM_STORAGE_DIR=         # Defaults to "<project>/local dam storage"

# Email (optional)
SMTP_HOST=
SMTP_PORT=465
SMTP_USER=
SMTP_PASS=
SMTP_FROM=
```

---

## 18. Future roadmap and scope

### Market positioning

This platform targets the gap that tools like Bynder ($100k+/yr) and Adobe AEM ($500k+/yr) leave open: mid-market creative agencies that need enterprise-grade DAM features without enterprise pricing or vendor lock-in on storage.

The three differentiators we are building toward:

1. **BYOS zero-markup storage** — clients use their own S3/GCS/R2, we charge for governance not storage
2. **Pre-ingest nomenclature enforcement** — file naming rules enforced at upload time, not after
3. **Vector RAG content search** — semantic search inside PDF scripts, video transcripts, creative briefs

### Competitive landscape (summarized)

| Competitor | Weakness we exploit |
|---|---|
| Bynder | $30k–$100k/yr, proprietary storage markup, no RAG search |
| Adobe AEM | $100k–$500k/yr, requires implementation partner, slow |
| Brandfolder | Limited workflow flexibility, no BYOS, weak vector search |
| Glean | Not a DAM — no binary storage, no naming enforcement |
| ImageKit | Developer-only, no governance, no document RAG |

### Upcoming features (priority order)

1. Client hierarchy system (Phase 1 — in design now, see Section 6)
2. Asset versioning + check-out locking (Phase 2)
3. External guest portal + expiring share links (Phase 3)
4. FFmpeg video transcoding worker (Phase 4)
5. Automated virus scanning at ingest (Phase 4)
6. Licensing and rights expiry engine (Phase 4)
7. Brand compliance approval workflow — asset-level approvals (Phase 4)
8. Full GCP production migration with Cloud SQL + Cloud Storage (ongoing)

---

## Appendix A: Key files to read when joining

| File | Why read it |
|---|---|
| `server/database/schema.ts` | The complete data model — understand this first |
| `server/utils/db.ts` | All database query functions |
| `server/utils/permission.ts` | How auth and permissions work on every request |
| `shared/utils/access-control.ts` | Permission resolution logic |
| `shared/constants/roles.ts` | Role hierarchy and permission keys |
| `server/utils/ingestionPipeline.ts` | The full file processing pipeline |
| `shared/utils/file-nomenclature.ts` | Naming rule validation logic |
| `nuxt.config.ts` | App configuration, storage mode detection |
| `.env.example` | All environment variables |
| `codebase_audit_report.md` | Known bugs and security issues — must read |

## Appendix B: Key composables for frontend work

| Composable | Purpose |
|---|---|
| `useFiles.ts` | Load and manage the file/folder listing |
| `useFileActions.ts` | Delete, rename, move, copy actions |
| `useUploadProgress.ts` | Track upload progress state |
| `useMultipartUpload.ts` | Large file chunked uploads |
| `useRag.ts` | RAG/vector indexing operations |
| `useRole.ts` | Current user's role and permission checks |
| `useSelected.ts` | Multi-select file state |
| `useShare.ts` | Share modal logic |

## Appendix C: Glossary

| Term | Meaning |
|---|---|
| **DAM** | Digital Asset Management — a system for storing, organizing, and governing digital files |
| **Org / Organization** | A single client tenant in the system |
| **Bucket** | Virtual root label for a tenant's file tree (always named "org") |
| **Adjacency list** | The tree structure used in the `files` table — every row has a `parent_id` |
| **BYOS** | Bring Your Own Storage — client connects their own S3/R2/GCS bucket |
| **RAG** | Retrieval-Augmented Generation — indexing documents into a vector DB for semantic search |
| **Nomenclature** | File and folder naming convention template enforced at upload time |
| **Soft delete** | Setting `deleted_at` instead of removing the row — enables trash/restore |
| **Tri-state permission** | A nullable boolean: `true` = grant, `false` = deny, `null` = inherit from role |
| **Magic bytes** | The binary header of a file that identifies its real type (not just extension) |
| **Deduplication** | Using MD5 hash to detect identical files and reuse the same storage bytes |
| **DLQ** | Dead-Letter Queue — where failed ingestion jobs go for inspection and retry |
| **Prospect** | A potential client in pitch phase (lives under `PROSPECTS/`) |
| **Sub-company** | A business unit or brand within a parent client organization (e.g., TCS under Tata Group) |
| **Campaign** | A time-bound project within a sub-company (e.g., `2024_Q1_Digital_Transformation`) |
| **Asset lifecycle stages** | The workflow path: Brief → WIP → Internal Review → Client Review → Finals → Archive |
| **Sector** | The industry vertical of a client (e.g., Real Estate, Electronics, B2B) — stored as metadata, not as a folder |

---

*Document maintained by: Engineering Team, CogCulture Agency*  
*Last updated: June 2025*  
*Next review: When Phase 1 (Client Hierarchy) implementation begins*
