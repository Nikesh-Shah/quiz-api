const isSuperAdmin = (user) => user?.role === "SUPER_ADMIN";

/** Super admins may act on anything; everyone else only on what they own. */
const canManage = (user, ownerId) => !!user && (isSuperAdmin(user) || ownerId === user.id);

module.exports = { isSuperAdmin, canManage };
