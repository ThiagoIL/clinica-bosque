const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // leitura/geração de planilhas (importação de pacientes): roda direto no Node, sem passar pelo bundler
  serverExternalPackages: ["exceljs"],
  experimental: {
    // anexos de contratos (até 10 MB por envio, com folga para o multipart)
    serverActions: { bodySizeLimit: "12mb" },
    proxyClientMaxBodySize: "12mb",
  },
  async redirects() {
    // "Fornecedores" e "Colaboradores" agora fazem parte de Profissionais
    return [
      { source: "/fornecedores", destination: "/profissionais", permanent: true },
      { source: "/colaboradores", destination: "/profissionais", permanent: true },
      // o Extrato saiu: o fluxo de caixa tem o filtro de conta e o Painel financeiro mostra as movimentações
      { source: "/financeiro/extrato", destination: "/financeiro/painel", permanent: false },
    ];
  },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      // o navegador precisa buscar sempre a versão nova do service worker
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
    ];
  },
};

export default nextConfig;
