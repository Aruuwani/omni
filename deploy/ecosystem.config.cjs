// pm2 process definitions (the supervisor). Secrets are NOT here: the app reads
// its restricted DATABASE_URL from a root-owned env file via Node's --env-file.
module.exports = {
  apps: [
    {
      name: 'omni',
      cwd: '/srv/omni/current',
      // Launch node directly: server.js only listens when it is the process
      // entrypoint (argv[1]), which pm2's own JS wrapper would defeat.
      script: '/usr/local/bin/node',
      args: '--env-file=/etc/omni/app.env src/server.js',
      interpreter: 'none',
      autorestart: true,
      max_restarts: 10,
      min_uptime: '5s',
    },
    {
      name: 'caddy',
      script: '/usr/local/bin/caddy',
      args: 'run --config /etc/omni/Caddyfile --adapter caddyfile',
      interpreter: 'none',
      env: { XDG_DATA_HOME: '/var/lib/omni-caddy', XDG_CONFIG_HOME: '/var/lib/omni-caddy' },
      autorestart: true,
    },
  ],
};
