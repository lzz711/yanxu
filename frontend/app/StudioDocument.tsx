export function StudioDocument({ children, pixel = false }: {
  children: React.ReactNode;
  pixel?: boolean;
}) {
  return (
    <html lang="zh-CN" className={pixel ? "campus-theme" : undefined}>
      <head>
        <meta name="theme-color" content="#102638" />
        <link rel="stylesheet" href="/pixel/assets/fonts/source-han-serif.css" />
      </head>
      <body><div id="root">{children}</div></body>
    </html>
  );
}
