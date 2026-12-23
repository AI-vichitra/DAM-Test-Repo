import { ArrowRight, Database, FileImage, FileText, Film, LockKeyhole, ShieldCheck, Sparkles } from "lucide-react";
import { useNavigate } from "react-router-dom";

const mediaTypes = [
  { label: "Documents", detail: "Briefs, plans and approved files", icon: FileText, accent: "text-violet-300", panel: "from-violet-500/20" },
  { label: "Photography", detail: "High resolution image libraries", icon: FileImage, accent: "text-sky-300", panel: "from-sky-500/20" },
  { label: "Motion", detail: "Video and campaign content", icon: Film, accent: "text-emerald-300", panel: "from-emerald-500/20" },
  { label: "Creative assets", detail: "A governed home for your work", icon: Sparkles, accent: "text-amber-300", panel: "from-amber-500/20" },
];

export function LandingPage() {
  const navigate = useNavigate();

  return (
    <main className="min-h-screen overflow-hidden bg-[#08090d] text-white">
      <header className="border-b border-white/10 bg-black/70">
        <div className="mx-auto flex h-[76px] max-w-[1440px] items-center justify-between px-5 sm:px-8 lg:px-12">
          <a href="/" className="flex items-center gap-3" aria-label="DAM home">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-indigo-600 shadow-lg shadow-violet-950/40">
              <Database className="h-5 w-5" />
            </span>
            <span className="text-sm font-bold tracking-[0.08em] sm:text-base">DAM WORKSPACE</span>
          </a>
          <button
            type="button"
            onClick={() => navigate("/signin")}
            className="rounded-full border border-white/20 px-5 py-2.5 text-sm font-semibold text-white transition hover:border-violet-300 hover:bg-white/5"
          >
            Sign in
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-[1440px] px-5 sm:px-8 lg:px-12">
        <section className="grid gap-12 pb-16 pt-16 sm:pt-24 lg:grid-cols-[1.15fr_0.85fr] lg:items-center lg:gap-16 lg:pb-24 lg:pt-28">
          <div>
            <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-violet-400/25 bg-violet-400/[0.07] px-4 py-2 text-xs font-semibold uppercase tracking-wide text-violet-200 sm:text-sm">
              <Sparkles className="h-4 w-4" /> Governed digital asset management
            </div>
            <h1 className="max-w-4xl text-5xl leading-[0.98] font-black tracking-[-0.055em] sm:text-6xl lg:text-7xl xl:text-[5.5rem]">
              Your assets,<br />
              <span className="bg-gradient-to-r from-white via-slate-200 to-violet-300 bg-clip-text text-transparent">ready for work.</span>
            </h1>
            <p className="mt-7 max-w-2xl text-base leading-7 text-slate-400 sm:text-lg sm:leading-8">
              Bring creative files, teams and access controls together in one organized workspace. Find the right asset and keep its use governed.
            </p>
            <button
              type="button"
              onClick={() => navigate("/signin")}
              className="mt-9 inline-flex items-center gap-3 rounded-lg bg-violet-500 px-6 py-3.5 text-sm font-bold text-white shadow-lg shadow-violet-950/40 transition hover:bg-violet-400"
            >
              Login to your workspace <ArrowRight className="h-4 w-4" />
            </button>
          </div>

          <section className="relative rounded-3xl border border-white/10 bg-gradient-to-br from-[#171522] to-[#0d0d12] p-6 shadow-2xl shadow-black/40 sm:p-8" aria-labelledby="workspace-access-title">
            <div className="absolute -top-16 right-4 h-40 w-40 rounded-full bg-violet-600/15 blur-3xl" />
            <div className="relative">
              <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-violet-400/20 bg-violet-400/[0.08] px-3 py-1.5 text-xs font-semibold text-violet-200">
                <span className="h-2 w-2 rounded-full bg-violet-400" /> Workspace access
              </div>
              <h2 id="workspace-access-title" className="text-2xl font-bold tracking-tight sm:text-3xl">Welcome to DAM</h2>
              <p className="mt-3 text-sm leading-6 text-slate-400 sm:text-base">
                Sign in to your organization workspace to manage its structure, users, invitations and access.
              </p>
              <button
                type="button"
                onClick={() => navigate("/signin")}
                className="mt-7 flex w-full items-center justify-center gap-2 rounded-xl bg-white px-5 py-3.5 text-sm font-bold text-slate-950 transition hover:bg-violet-100"
              >
                <LockKeyhole className="h-4 w-4" /> Sign in to DAM
              </button>
              <button
                type="button"
                onClick={() => navigate("/superadmin")}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-5 py-3.5 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.08]"
              >
                <ShieldCheck className="h-4 w-4 text-violet-300" /> Superadmin portal
              </button>
            </div>
          </section>
        </section>

        <section className="border-t border-white/10 py-8 sm:py-10" aria-labelledby="media-heading">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <h2 id="media-heading" className="text-xs font-bold tracking-[0.14em] text-slate-300 uppercase sm:text-sm">A workspace for every asset</h2>
            <p className="text-xs text-slate-500 sm:text-sm">Documents, images, motion and creative work</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {mediaTypes.map(({ label, detail, icon: Icon, accent, panel }) => (
              <article key={label} className={`rounded-2xl border border-white/[0.08] bg-gradient-to-br ${panel} to-[#111219] p-5`}>
                <Icon className={`h-5 w-5 ${accent}`} />
                <h3 className="mt-8 text-sm font-bold text-white">{label}</h3>
                <p className="mt-1 text-xs leading-5 text-slate-400">{detail}</p>
              </article>
            ))}
          </div>
        </section>

        <footer className="flex flex-col gap-2 border-t border-white/10 py-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <span>DAM Workspace</span>
          <span>Secure, organized access for your organization.</span>
        </footer>
      </div>
    </main>
  );
}
