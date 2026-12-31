for (const name of Object.keys(process.env)) if (/^(ELECTRON|VSCODE|CHROME)_/.test(name)) delete process.env[name]
