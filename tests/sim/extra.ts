// Agregă testele suplimentare: Riven (modificatori) și Nyx (întâlniri, boss).
export default async function extra(t: any) {
  for (const name of ['./extra_riven', './extra_nyx', './extra_atlas', './extra_hub', './extra_bot']) {
    const m = await import(name).catch((e) => { if (!String(e).includes('Cannot find')) throw e; return null; });
    if (m && typeof m.default === 'function') await m.default(t);
  }
}
