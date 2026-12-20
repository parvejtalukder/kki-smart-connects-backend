# KKI Smart Connects — Backend

The server application for **KKI Smart Connects**, an *Integrated Publication, Editorial and Communication Platform* built for **Kavya Kishor International (KKI)**.

| | |
|---|---|
| **Organization** | Kavya Kishor International (KKI) |
| **Project** | KKI Smart Connects |
| **Title** | Integrated Publication, Editorial and Communication Platform |
| **Submitted By** | Md Parvej Husen Talukder (48002) |
| **Department** | Department of Computer Science and Engineering |
| **Institution** | Sylhet International University |

---

## 1. Project Overview

The backend is the API application that powers KKI Smart Connects. It exposes a **REST API** and a **Socket.IO** real-time server on top of **Node.js and Express**, stores data in **MongoDB**, and handles authentication, media storage and message translation.

Its role in the platform:

- Verify users with **Firebase Authentication** and enforce role-based access.
- Manage users, authorship applications, author verification, publications (posts) and the media library.
- Serve the public magazine and author APIs in a privacy-safe way (only published works from verified authors).
- Power **Smart Connects** one-to-one messaging with real-time delivery and automatic translation.
- Store and delete images through **Cloudinary**.

The backend does **not** render any user interface — the `kki-smart-connects-frontend` application consumes these APIs.

> **Original vision vs. current implementation.** The original proposal described KKI Smart Connects as an integrated publication, editorial and communication platform. This implementation delivers the core of that vision, but a number of proposed items are **not** implemented in this codebase: a full multi-stage peer-review workflow (screening / revision / editorial decision), Editor / Reviewer / Committee roles, revision history, group conversations, a follower/notification system, standalone page management, and a persistent audit log. The documentation below describes only what actually exists. The public KKI Magazine at `en.kavyakishor.com` is a separate system and is not served by this project.

---

## 2. Main Responsibilities and Features

### Authentication and authorization
- Firebase ID-token verification on every protected route (`verifyFirebaseToken`).
- Role / permission middleware: `requireAdmin`, `requireVerifiedAuthor`, `requireMediaAccess`.
- Blocked-account handling (blocked users are rejected with `ACCOUNT_BLOCKED` and disconnected from chat).

### User management
- Self-service profile endpoints: read, create/sync, update profile, and set the messaging language.
- Admin user management: list, search, filter by role/status, change a user's role, and block/unblock users (with safeguards so at least one active admin always remains).

### Author verification and management
- Authorship application submission (`POST /api/authors/application`) — a user submits one work per application.
- Admin application review with statuses `submitted`, `under_review`, `approved`, `rejected` and an optional review note.
- Approving an application verifies the author; admins can also verify or revoke verification directly.
- Verified-author-only Author Studio endpoints.

### Publication and submission management
- Authors can create drafts, save drafts, submit for review (`pending`), edit and delete their **own unpublished** posts.
- Admins can create, read, update and delete posts; publish (`draft`/`pending` → `published`) and unpublish (`published` → `draft`).
- Publishing requires a verified author and generates a unique slug automatically.
- Post categories: `Poem`, `Article`, `Story`, `Essay`.

### Admin operations
- Applications review, author verification, publications management, user management, and the media library.

### Media management
- Cloudinary-backed image upload with metadata (`alt`, `title`, `caption`).
- Search, list, read, update metadata, and soft-delete images.
- Reference protection: an image referenced by any (published or unpublished) post cannot be deleted.
- Profile photo upload endpoint.

### Smart Connects messaging
- One-to-one messaging with a conversation list and message history.
- Real-time delivery and translation updates over Socket.IO (`newMessage`, `messageTranslated`).
- "Message Author" resolution endpoint (verified authors only).

### Real-time communication
- Socket.IO connections authenticated by Firebase ID token and grouped into per-user rooms (`user:<id>`).
- Blocked accounts are disconnected.

### Public Magazine and author APIs
- `GET /api/posts` — published works from verified authors (with search, category filter, pagination and featured images).
- `GET /api/articles/:slug` — a single article (accepts a slug or ObjectId) with related/recent posts.
- `GET /api/authors` and `GET /api/authors/:id` — public author directory and profiles.

---

## 3. Technologies Used

| Category | Technology / Library |
|---|---|
| Runtime | Node.js |
| Framework | Express 5 (ES modules) |
| Database | MongoDB (native `mongodb` driver) |
| Authentication | `firebase-admin` (Firebase Authentication token verification) |
| Real-time | `socket.io` |
| Media storage | `cloudinary` + `multer` (image upload) |
| Translation | OpenRouter API |
| Environment config | `dotenv` |
| Cross-origin | `cors` |
| Development tooling | `nodemon` |

---

## 4. Database Structure

The backend uses **MongoDB** (database name defaults to `kki_smart_connects`, configurable via `DB_NAME`). Collections are created implicitly by the MongoDB driver; the main collections are:

| Collection | Purpose |
|---|---|
| `users` | User accounts synced from Firebase. Stores `firebaseUid`, `email`, `displayName`, `photoURL`, `bio`, `gender`, `language`, `socialLinks`, `role` (`reader`/`author`/`admin`), `status` (`active`/`blocked`), and timestamps. |
| `authors` | Author records separate from user accounts. Stores `userId`, `firebaseUid`, `publicName`, `slug`, `photoURL`, and the `verified` flag (with `verifiedAt` / `verifiedBy`). |
| `applications` | Authorship applications. Stores `userId`, `authorId`, `type`, `status` (`submitted`/`under_review`/`approved`/`rejected`), `postIds`, `reviewNote`, `reviewedBy`/`reviewedAt`, and timestamps. |
| `posts` | Publications/works. Stores `authorId`, `userId`, `applicationId`, `title`, `theme`, `category`, `content`, `wordCount`, `status` (`draft`/`pending`/`published`), `slug`, `featuredMediaId`, `publishedAt`/`publishedBy`, and timestamps. |
| `media` | Media library items. Stores `publicId`, `url`, `format`, `bytes`, `width`/`height`, metadata (`alt`/`title`/`caption`), `uploadedBy`, `uploaderType` (`admin`/`author`), `authorId`, and `status` (`active`/`deleting`/`deleted`). |
| `messages` | Chat messages. Stores `senderId`, `receiverId`, an optional `textMessage` (`originalText`, `translatedText`, `translationStatus`, languages), an optional `imageMessage`, and timestamps. |

## 5. Project Structure

```
kki-smart-connects-backend/
├── src/
│   ├── app.js                     # Express app: middleware, route mounting, 404/error handlers
│   ├── server.js                  # Entry point: connects DB, starts HTTP + Socket.IO server
│   ├── config/
│   │   ├── mongodb.js             # MongoDB connection (connectDB / getDB / closeDB)
│   │   ├── firebaseAdmin.js       # Firebase Admin initialization (token verification)
│   │   ├── cloudinary.js          # Cloudinary configuration
│   │   └── socket.js              # Socket.IO server + per-user rooms + auth
│   ├── controllers/               # Request handlers
│   │   ├── users.controller.js    # /api/users (self-service)
│   │   ├── authors.controller.js  # /api/authors (application submission + slug helpers)
│   │   ├── publicAuthors.controller.js  # public author directory & profiles
│   │   ├── publicPosts.controller.js    # public magazine feed
│   │   ├── articles.controller.js       # public single article
│   │   ├── author.controller.js         # Author Studio read endpoints + status
│   │   ├── authorPosts.controller.js    # Author post create/update/delete
│   │   ├── admin.controller.js          # applications, authors, post status
│   │   ├── adminPosts.controller.js     # admin post CRUD
│   │   ├── adminUsers.controller.js     # admin user management
│   │   ├── media.controller.js          # media library
│   │   ├── messages.controller.js       # messaging + translation
│   │   ├── translate.controller.js      # manual translation endpoint
│   │   └── uploads.controller.js        # profile photo upload
│   ├── middleware/
│   │   ├── verifyFirebaseToken.js       # verify Bearer token (Firebase Admin)
│   │   ├── requireAdmin.js              # role === "admin" guard
│   │   ├── requireVerifiedAuthor.js     # verified author guard
│   │   ├── requireMediaAccess.js        # admin or verified author guard
│   │   └── upload.js                    # multer image upload (JPEG/PNG/WebP, 5 MB)
│   ├── routes/                   # Express routers per module
│   └── services/
│       ├── media.storage.js      # Cloudinary upload/destroy helpers
│       ├── message.services.js   # OpenRouter translation
│       ├── postPayload.js        # post payload validation + featured media
│       └── publicPost.helpers.js # featured image resolution + excerpt building
├── .env                          # environment variables (git-ignored)
└── package.json
```

`src/app.js` mounts these route groups (all under `/api`):

```
/api/users      /api/authors    /api/admin    /api/author
/api/posts      /api/articles   /api/media    /api/uploads
/api/messages   /api/translate  /api/health
```

---

## 6. API Overview

All API responses are JSON with a `success` flag and a human-readable `message`. Protected routes require an `Authorization: Bearer <idToken>` header.

### Public (no authentication)

| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Health check. |
| GET | `/api/posts` | Published works from verified authors. Query: `q`, `category`, `page`, `limit`. |
| GET | `/api/articles/:slug` | Single article by slug or ObjectId. |
| GET | `/api/authors` | Public author directory (verified authors). Query: `q`, `page`. |
| GET | `/api/authors/:id` | Public author profile by slug or id. Query: `page`. |

### Authenticated (any signed-in user)

| Method | Path | Description |
|---|---|---|
| GET | `/api/users/me` | Get the current user's full profile. |
| PUT | `/api/users/me` | Create / sync the current user's database record. |
| PATCH | `/api/users/me` | Update own profile (displayName, bio, gender, photoURL, socialLinks). |
| PATCH | `/api/users/update/language` | Update the messaging language. |
| POST | `/api/authors/application` | Submit an authorship application (one work). |
| GET | `/api/author/application-status` | Current user's application status. |
| GET | `/api/messages/users` | List other active users for chat discovery. |
| GET | `/api/messages/conversations` | List the current user's conversations. |
| GET | `/api/messages/:id` | Message history with a user. |
| POST | `/api/messages/send/:id` | Send a message to a user. |
| GET | `/api/messages/author/:id` | Resolve a verified author as a chat target. |
| GET | `/api/translate/get` | Translate text (manual translation). |
| POST | `/api/uploads/profile` | Upload a profile photo. |

### Verified authors

| Method | Path | Description |
|---|---|---|
| GET | `/api/author/studio` | Author Studio summary (author, account, applications, posts, counts). |
| GET | `/api/author/applications/:id` | Author's own application detail. |
| GET | `/api/author/posts/:id` | Author's own post detail. |
| POST | `/api/author/posts` | Create a post (status `draft` or `pending`). |
| PATCH | `/api/author/posts/:id` | Update an own unpublished post. |
| DELETE | `/api/author/posts/:id` | Delete an own unpublished post. |

### Media (admin or verified author)

| Method | Path | Description |
|---|---|---|
| GET | `/api/media` | List media. Query: `q`, `format`, `page`, `limit`. |
| POST | `/api/media` | Upload an image (with metadata). |
| GET | `/api/media/:id` | Get a media item. |
| PATCH | `/api/media/:id` | Update metadata (`alt`, `title`, `caption`). |

### Administrators only

| Method | Path | Description |
|---|---|---|
| GET | `/api/admin/applications` | List applications. Query: `status`, `type`, `q`, `page`. |
| GET | `/api/admin/applications/:id` | Application detail with applicant, author and posts. |
| PATCH | `/api/admin/applications/:id/status` | Change application status (`under_review`/`approved`/`rejected`) with optional note. |
| GET | `/api/admin/authors` | List authors. Query: `verified`, `q`, `page`. |
| PATCH | `/api/admin/authors/:id/verify` | Verify or revoke an author. |
| GET | `/api/admin/posts` | List posts. Query: `status`, `category`, `q`, `page`. |
| POST | `/api/admin/posts` | Create a post (draft or published). |
| GET | `/api/admin/posts/:id` | Get a post with author/owner relations. |
| PATCH | `/api/admin/posts/:id/status` | Publish or unpublish a post. |
| PATCH | `/api/admin/posts/:id` | Update a post. |
| DELETE | `/api/admin/posts/:id` | Delete a post. |
| GET | `/api/admin/users` | List users. Query: `role`, `status`, `q`, `page`. |
| GET | `/api/admin/users/:id` | Get a user (with author profile). |
| PATCH | `/api/admin/users/:id/role` | Change a user's role. |
| PATCH | `/api/admin/users/:id/status` | Block or unblock a user. |
| DELETE | `/api/media/:id` | Delete a media item (admin only). |

---

## 7. Authentication and Authorization

### Firebase Authentication
- The backend does **not** store passwords. Authentication is delegated to **Firebase Authentication** (email/password and Google, handled by the frontend SDK).
- On every protected request the frontend sends a Firebase **ID token** in the `Authorization: Bearer <token>` header.

### Backend token verification
- `verifyFirebaseToken` validates the ID token using **Firebase Admin** (`adminAuth.verifyIdToken`), then looks up the matching `users` document by `firebaseUid`.
- If the user account is blocked, it returns `403` with code `ACCOUNT_BLOCKED`.
- If verification passes, `req.user` is set and the request proceeds.

### Role permissions
The system supports three `users.role` values — `reader` (default), `author`, and `admin`. **Authorship is not a user role**; it is tracked separately in the `authors` collection through a `verified` flag.

| Middleware | Requirement |
|---|---|
| `verifyFirebaseToken` | A valid, non-blocked Firebase ID token. |
| `requireAdmin` | `users.role === "admin"` (and not blocked). |
| `requireVerifiedAuthor` | An `authors` record with `verified === true` for the signed-in user (and not an admin account). |
| `requireMediaAccess` | An admin, or a verified author. |

### Verified-author restrictions
- A verified author can only manage their **own** posts (`authorId` is checked against the request).
- Authors cannot publish their own work and cannot edit or delete published posts — publishing, unpublishing and full post management are admin-only.
- Publishing a post also requires the author to be verified at that moment.

### Public/private data boundaries
- Public endpoints (`/api/posts`, `/api/articles`, `/api/authors`) return only published works from verified authors, and no private account fields such as `email`, `firebaseUid`, `role` or `status`.
- Media deletion is admin-only and is refused when a media item is referenced by any post.

## 8. Installation and Configuration

### Prerequisites
- Node.js (a recent LTS release)
- npm
- A running MongoDB instance (or a MongoDB Atlas connection string)
- A Firebase project (with the Firebase Admin SDK configured)
- A Cloudinary account (for image storage)
- An OpenRouter API key (for message translation)

### 1. Install dependencies

```bash
cd kki-smart-connects-backend
npm install
```

### 2. Configure environment variables

Create a `.env` file in the project root. Use placeholder values below — never commit real credentials.

```env
# Server
PORT=5000
CLIENT_URL=http://localhost:3000

# Database
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/<db>
DB_NAME=kki_smart_connects

# Firebase Admin (a JSON service-account string, or omit for application default credentials)
FIREBASE_SERVICE_ACCOUNT_JSON={"type":"service_account", ...}

# Cloudinary
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret

# OpenRouter translation
OPENROUTER_API_KEY=your_openrouter_key
OPENROUTER_TRANSLATION_MODEL=your_model_name
```

Notes:
- `firebaseAdmin.js` uses the `FIREBASE_SERVICE_ACCOUNT_JSON` environment variable if present, otherwise it falls back to Google application default credentials.
- `.env` and any service-account key file are **git-ignored** (see `.gitignore`) and must never be committed.

---

## 9. Running the Backend

### Development

```bash
npm run dev
```

Runs the server with `nodemon` (auto-restarts on file changes). It connects to MongoDB, then starts the REST API and Socket.IO server on `PORT` (default `5000`).

### Production

```bash
npm start
```

Runs `node src/server.js`. A health check is available at `GET /api/health`.

### Environment variable reference

| Variable | Purpose |
|---|---|
| `PORT` | Server port (default `5000`). |
| `CLIENT_URL` | Allowed CORS / Socket.IO origin (default `http://localhost:3000`). |
| `MONGODB_URI` | MongoDB connection string (required). |
| `DB_NAME` | Database name (default `kki_smart_connects`). |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Firebase Admin service account (JSON string) or application default credentials. |
| `CLOUDINARY_CLOUD_NAME` / `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` | Cloudinary image storage credentials. |
| `OPENROUTER_API_KEY` | OpenRouter key for message translation. |
| `OPENROUTER_TRANSLATION_MODEL` | (Optional) translation model override. |

> Translation happens asynchronously after a message is sent, so messaging still works if translation is not fully configured — the message is stored and its translation status is marked `failed` on error.

---

## Related

- Frontend application: `kki-smart-connects-frontend/README.md`