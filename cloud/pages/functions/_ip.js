// Ziyaretçinin gerçek IP'si sunucuya bu başlıklarla iletilir. Cloudflare, siteden sunucuya giden isteklerde
// cf-connecting-ip'yi sitenin kendi adresiyle değiştirdiği için gerekli. x-pl-key gizli anahtardır (PROXY_KEY):
// sunucu sadece anahtar doğruysa x-pl-ip'ye güvenir, böylece dışarıdan kimse IP taklit edemez.
export function ipHeaders(request, env) {
  return { 'x-pl-ip': request.headers.get('cf-connecting-ip') || '', 'x-pl-key': (env && env.PROXY_KEY) || '' };
}
