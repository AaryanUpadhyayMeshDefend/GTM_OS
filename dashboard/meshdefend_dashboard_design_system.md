# MeshDefend GTM OS - Design System & UI Guidelines

## 1. Design Philosophy: "Enterprise Standard, Not AI Magic"
The MeshDefend internal dashboard is a professional tool for GTM teams, executives, and editors. It must feel like a robust, high-performance financial or ERP system, not a consumer AI toy.

*   **No "AI Gimmicks":** Avoid neon gradients, glowing borders, or sparkle (✨) icons. Automation should feel like a background utility, not magic.
*   **White Standard (Light Mode Default):** Crisp white backgrounds, subtle gray borders, and high-contrast text. Dark mode is strictly optional and not the primary design focus.
*   **High-Density & Scannable:** GTM teams need to read data fast. Use dense tables, clear typography, and compact padding.
*   **Action-Oriented:** The UI must guide the user to their next task (Approve, Edit, Reject) with zero ambiguity.

---

## 2. Color Palette (Tailwind CSS)

The color palette is built on warm Slate neutrals and MeshDefend Orange for primary actions. Blue, green, amber, violet, and red remain available for clear, meaningful data and status accents.

### Backgrounds & Surfaces
*   **App Background:** Warm `bg-slate-50` - Gives a subtle contrast against white cards.
*   **Card/Container Background:** `bg-white` (`#FFFFFF`) - Pure white for all data tables, forms, and approval cards.
*   **Borders & Dividers:** `border-slate-200` (`#E2E8F0`) - Crisp, thin borders. No glowing effects.

### Typography Colors
*   **Primary Text (Headings/Data):** `text-slate-900` (`#0F172A`) - High contrast, easy to read.
*   **Secondary Text (Labels/Metadata):** `text-slate-500` (`#64748B`) - Used for dates, source links, and minor details.
*   **Muted Text (Placeholders):** `text-slate-400` (`#94A3B8`).

### Brand & Action Colors
*   **Primary Action (Create / Search / Submit):** `bg-orange-600` (`#EA580C`). Hover: `bg-orange-700`.
*   **Information / LinkedIn:** `text-blue-700` / `bg-blue-50`.
*   **Destructive/Reject:** `text-red-600` (`#DC2626`) / `bg-red-50` (for subtle backgrounds).
*   **Warning/Draft:** `text-amber-600` (`#D97706`) / `bg-amber-50`.
*   **Success/Published:** `text-emerald-600` (`#059669`) / `bg-emerald-50`.

---

## 3. Typography
Use a clean, standard sans-serif font. No quirky or overly stylized fonts.
*   **Primary Font:** `Inter` or standard System Sans (San Francisco, Segoe UI).
*   **Font Weights:** 
    *   Regular (400) for body and table data.
    *   Medium (500) for table headers and button text.
    *   Semibold (600) for page titles and card headers.
*   **Sizing:** Keep text small and professional. Default body size should be `text-sm` (14px).

---

## 4. Component Styling (Shadcn UI Defaults)

### Borders and Radius
*   **Border Radius:** Use `rounded-md` (0.375rem) or `rounded-lg` (0.5rem). Avoid `rounded-full` (pill shapes) except for status badges or avatars. 
*   **Shadows:** Use standard drop shadows `shadow-sm` for cards. **Never use colored or large spread shadows.**

### Buttons
*   **Primary:** Solid orange background, white text, medium weight, slightly rounded corners. Keep green for success states and red for destructive actions.
*   **Secondary/Outline:** White background, slate border, slate text. (e.g., `Request evidence`).
*   **Ghost:** No background or border until hover. Use for table actions (e.g., Edit icon).

### Data Tables (The Core UI)
*   Use `TanStack Table` with standard Shadcn styling.
*   Compact padding (`py-2 px-3`).
*   Horizontal dividers only (`border-b border-slate-200`). No vertical borders inside the table body.
*   Sticky headers for long lists.
*   **Empty States:** Simple text: "No pending approvals." No cute illustrations.

### Badges & Status Indicators
*   Keep them subtle. Use a light background with colored text, not solid blocks of bright color.
*   `[Draft]` = `bg-slate-100 text-slate-700`
*   `[Pending Approval]` = `bg-amber-50 text-amber-700`
*   `[Published]` = `bg-emerald-50 text-emerald-700`
*   `[Blocked/Failed]` = `bg-red-50 text-red-700`

---

## 5. Standard Layout Structure

### 1. Sidebar (Left Navigation)
*   **Width:** Fixed 240px.
*   **Color:** Dark slate (`#0F172A`) with high-contrast navigation text.
*   **Content:**
    *   MeshDefend Logo (Top left).
*   Active navigation: Orange text and a light orange background on the current section.
    *   Deferred Modules (Outbound Engines 05-10) should be visible but faded (`opacity-50`) with a small "Coming Soon" or lock icon.
    *   Entra ID sign-out and user access (Bottom, if present in the shell).

### 2. Top Header (Control Bar)
*   **Height:** Fixed 56px.
*   **Color:** White (`#FFFFFF`) with a subtle bottom border.
*   **Content:** Show the signed-in Entra ID user and active environment badge on the right (for example, `Production`). Never label the environment as Production unless deployment configuration confirms it.

### 3. Main Content Area
*   **Background:** Light gray (`#F8FAFC`).
*   **Surfaces:** White (`#FFFFFF`) cards and data tables.
*   **Width:** Use full width for high-density tables and a readable bounded width for forms or editors.
*   **Page Header:** Title (`text-2xl font-semibold`), Subtitle, and Primary Page Action (Top right).

---

## 6. Representing "AI" in the UI
Since we are actively avoiding the "AI gimmick" look, how do we show that the system is doing the work?

*   **Use Audit Logs:** Show *how* the data was fetched. E.g., `Gathered by Gemini via Serper.dev on [Date/Time]`.
*   **Confidence Scores:** Show data quality using clean progress bars or text (e.g., `Confidence: High (Official Source)`), not glowing magic wands.
*   **Clear Delineation:** Make it visually obvious what the system drafted versus what a human has approved. Use a subtle blue left-border for system-generated drafts awaiting review.
