const express = require("express");
const authController = require("../controllers/authController");
const requireAuth = require("../middleware/requireAuth");
const settingsController = require("../controllers/settingsController");

const router = express.Router();

router.post("/signup", authController.signup);
router.post("/login", authController.login);
router.post("/logout", authController.logout);
router.get("/me", requireAuth, authController.me);
router.patch("/profile", requireAuth, settingsController.updateProfile);
router.patch("/password", requireAuth, settingsController.changePassword);
router.patch("/notifications", requireAuth, settingsController.updateNotifications);
router.get("/invitations", requireAuth, settingsController.getIncomingInvitations);
router.get("/invitations/blocked", requireAuth, settingsController.getBlockedInvitations);
router.post("/invitations/:inviteId/unblock", requireAuth, settingsController.unblockInvitationSender);
router.post("/invitations/:inviteId/accept", requireAuth, settingsController.acceptInvite);
router.post("/invitations/:inviteId/reject", requireAuth, settingsController.rejectInvite);
router.get("/partners", requireAuth, settingsController.listPartners);
router.post("/partners/invites", requireAuth, settingsController.invitePartner);
router.delete("/partners/invites/:inviteId", requireAuth, settingsController.cancelInvite);
router.patch("/partners/:partnerId", requireAuth, settingsController.changePartnerRole);
router.delete("/partners/:partnerId", requireAuth, settingsController.removePartner);

module.exports = router;
