{
  const saved = localStorage.getItem('cloth.theme') ?? 'dark'
  const light = saved === 'light' || (saved === 'system' && matchMedia('(prefers-color-scheme: light)').matches)
  document.documentElement.dataset.theme = light ? 'light' : 'dark'
}
