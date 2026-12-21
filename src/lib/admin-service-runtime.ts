export function isAdminServiceRuntime() {
  return process.env.ROBO5_ADMIN_SERVICE === 'true';
}

export function shouldLoadAdSense(
  nodeEnv = process.env.NODE_ENV,
  isAdminService = isAdminServiceRuntime(),
) {
  return nodeEnv === 'production' && !isAdminService;
}
