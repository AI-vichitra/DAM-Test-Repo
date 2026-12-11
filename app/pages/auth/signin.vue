<script setup lang="ts">
definePageMeta({ layout: "guest" });
useSeoMeta({
  title: "Sign In • Digital Asset Management",
});

const docTypes = [
  { ext: "PDF", icon: "lucide:file-text", boxClass: "border-rose-500/35 bg-rose-500/15 text-rose-300" },
  { ext: "DOCX", icon: "lucide:file-type-2", boxClass: "border-blue-500/35 bg-blue-500/15 text-blue-300" },
  { ext: "PPTX", icon: "lucide:presentation", boxClass: "border-amber-500/35 bg-amber-500/15 text-amber-300" },
  { ext: "XLSX", icon: "lucide:file-spreadsheet", boxClass: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300" },
  { ext: "TXT", icon: "lucide:file-code", boxClass: "border-violet-500/35 bg-violet-500/15 text-violet-300" },
];
</script>

<template>
  <div class="relative min-h-screen w-full bg-black text-white selection:bg-indigo-500 selection:text-white flex flex-col justify-between overflow-x-hidden">
    <!-- Ambient glowing backdrops -->
    <div class="pointer-events-none fixed -top-40 left-1/2 -translate-x-1/2 w-[1000px] h-[500px] bg-gradient-to-b from-indigo-600/15 via-purple-600/5 to-transparent blur-[120px] -z-10" />
    <div class="pointer-events-none fixed bottom-0 right-0 w-[600px] h-[400px] bg-gradient-to-tl from-indigo-900/10 to-transparent blur-[140px] -z-10" />

    <!-- Top Navbar -->
    <GuestTopbar />

    <!-- Main Hero + Auth section -->
    <main class="w-full max-w-7xl mx-auto px-6 sm:px-12 py-12 lg:py-16 grow flex flex-col justify-center gap-16 lg:gap-20">
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-8 items-center w-full">
        <!-- Left Hero Content -->
        <div class="lg:col-span-7 flex flex-col gap-6 text-left">
          <div class="inline-flex items-center gap-2 rounded-full border border-indigo-500/20 bg-indigo-500/10 px-3.5 py-1 text-xs font-semibold text-indigo-400 w-fit">
            <UIcon name="lucide:sparkles" class="size-3.5" />
            ENTERPRISE DIGITAL ASSET MANAGEMENT
          </div>

          <h1 class="text-4xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-white leading-[1.08]">
            TURN ASSETS INTO
            <span class="block bg-gradient-to-r from-white via-zinc-200 to-zinc-500 bg-clip-text text-transparent">
              POWERFUL WORKFLOWS.
            </span>
          </h1>

          <p class="text-base sm:text-lg text-zinc-400 max-w-xl font-normal leading-relaxed">
            Centralized creative asset governance with instant semantic search, multi-format media ingestion, and isolated departmental permissions.
          </p>
        </div>

        <!-- Right Side: Auth Card -->
        <div class="lg:col-span-5 flex justify-center lg:justify-end w-full">
          <AuthCard
            title="Sign In to DAM"
            description="Sign in through Google OAuth to access your organization workspace."
          />
        </div>
      </div>

      <!-- Supported Media & Intelligence (full-width showcase pushed below hero) -->
      <section class="w-full pt-10 border-t border-zinc-800/80">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-5">
          <div class="text-xs font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-2">
            <UIcon name="lucide:layers" class="size-4 text-indigo-400" />
            Supported Media &amp; Intelligence
          </div>
          <span class="text-xs text-zinc-500">Documents, High-Res Photography, Motion &amp; Creative Assets</span>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <!-- Card 1: All Document Types Logos -->
          <div class="group relative h-56 overflow-hidden rounded-2xl border border-zinc-800/90 bg-gradient-to-br from-slate-900/95 via-[#0d0d14] to-indigo-950/50 p-5 flex flex-col justify-between transition-all duration-300 hover:border-indigo-400/50 hover:-translate-y-1 hover:shadow-[0_14px_34px_rgba(99,102,241,0.2)]">
            <div class="flex items-center justify-between">
              <span class="text-[10px] font-bold uppercase tracking-wider text-indigo-300 bg-indigo-500/15 border border-indigo-500/30 px-2.5 py-0.5 rounded-full">
                DOCS
              </span>
              <UIcon name="lucide:files" class="size-4.5 text-zinc-400 group-hover:text-indigo-300 transition-colors" />
            </div>

            <!-- Logo Grid for PDF, DOCX, PPTX, XLSX, TXT -->
            <div class="grid grid-cols-3 gap-2 my-auto py-2">
              <div
                v-for="doc in docTypes"
                :key="doc.ext"
                :class="[
                  'flex flex-col items-center justify-center rounded-xl border px-2 py-2.5 backdrop-blur-xs transition-transform duration-200 group-hover:scale-105',
                  doc.boxClass,
                ]"
              >
                <UIcon :name="doc.icon" class="size-4 mb-1" />
                <span class="text-[9px] font-extrabold tracking-wide leading-none">{{ doc.ext }}</span>
              </div>
            </div>

            <div>
              <div class="text-sm font-bold text-white truncate">Documents</div>
              <div class="text-[11px] text-zinc-400 font-mono truncate mt-0.5">PDF • DOCX • PPTX • XLSX</div>
            </div>
          </div>

          <!-- Card 2: HD Natural Image 1 -->
          <div class="group relative h-56 overflow-hidden rounded-2xl border border-zinc-800/90 bg-[#0d0d12] transition-all duration-300 hover:border-sky-400/50 hover:-translate-y-1 hover:shadow-[0_14px_34px_rgba(56,189,248,0.2)]">
            <img
              src="/showcase/natural-alpine.jpg"
              alt="Alpine lake natural photography showcase"
              class="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
            />
            <div class="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-black/30" />
            <div class="relative z-10 h-full p-5 flex flex-col justify-between">
              <div class="flex items-center justify-between">
                <span class="text-[10px] font-bold uppercase tracking-wider text-white bg-black/55 backdrop-blur-md border border-white/15 px-2.5 py-0.5 rounded-full">
                  IMAGE
                </span>
                <UIcon name="lucide:image" class="size-4.5 text-sky-300 drop-shadow" />
              </div>
              <div>
                <div class="text-sm font-bold text-white truncate">High-Res Photos</div>
                <div class="text-[11px] text-zinc-300 font-mono truncate mt-0.5">JPG • PNG • RAW</div>
              </div>
            </div>
          </div>

          <!-- Card 3: Free HD Royalty-Free Video -->
          <div class="group relative h-56 overflow-hidden rounded-2xl border border-zinc-800/90 bg-[#0d0d12] transition-all duration-300 hover:border-emerald-400/50 hover:-translate-y-1 hover:shadow-[0_14px_34px_rgba(16,185,129,0.2)]">
            <video
              src="/showcase/campaign-reel.mp4"
              autoplay
              loop
              muted
              playsinline
              preload="auto"
              class="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
            />
            <div class="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-black/35" />
            <div class="relative z-10 h-full p-5 flex flex-col justify-between">
              <div class="flex items-center justify-between">
                <span class="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-white bg-black/55 backdrop-blur-md border border-white/15 px-2.5 py-0.5 rounded-full">
                  <span class="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  VIDEO
                </span>
                <UIcon name="lucide:play-circle" class="size-4.5 text-emerald-300 drop-shadow" />
              </div>
              <div>
                <div class="text-sm font-bold text-white truncate">HD Motion Reels</div>
                <div class="text-[11px] text-zinc-300 font-mono truncate mt-0.5">MP4 • MOV • 4K</div>
              </div>
            </div>
          </div>

          <!-- Card 4: HD Natural Image 2 -->
          <div class="group relative h-56 overflow-hidden rounded-2xl border border-zinc-800/90 bg-[#0d0d12] transition-all duration-300 hover:border-amber-400/50 hover:-translate-y-1 hover:shadow-[0_14px_34px_rgba(251,191,36,0.18)]">
            <img
              src="/showcase/natural-coastal.jpg"
              alt="Coastal sunset natural photography showcase"
              class="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-110"
            />
            <div class="absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-black/30" />
            <div class="relative z-10 h-full p-5 flex flex-col justify-between">
              <div class="flex items-center justify-between">
                <span class="text-[10px] font-bold uppercase tracking-wider text-white bg-black/55 backdrop-blur-md border border-white/15 px-2.5 py-0.5 rounded-full">
                  CREATIVE
                </span>
                <UIcon name="lucide:camera" class="size-4.5 text-amber-300 drop-shadow" />
              </div>
              <div>
                <div class="text-sm font-bold text-white truncate">Studio Visuals</div>
                <div class="text-[11px] text-zinc-300 font-mono truncate mt-0.5">WEBP • PSD • SVG</div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </main>

    <!-- Clean Footer -->
    <footer class="w-full border-t border-white/5 py-6 px-6 sm:px-12 text-center text-xs text-zinc-400 flex items-center justify-center">
      <div>
        © 2026 Digital Asset Management (DAM). All rights reserved.
      </div>
    </footer>
  </div>
</template>
