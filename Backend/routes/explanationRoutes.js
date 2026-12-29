import express from "express";
import isAuthenticated from "../middlewares/isAuthenticated.js";
import { askFollowUp, getExplanation } from "../controllers/Explanation.controller.js";
// import { getExplanation, askFollowUp } from "../controllers/explanation.controller.js";

const router = express.Router();

// POST /api/v1/explain            -> step-by-step explanation for one wrong answer
router.post("/", isAuthenticated, getExplanation);

// POST /api/v1/explain/follow-up  -> student's follow-up question
router.post("/follow-up", isAuthenticated, askFollowUp);

export default router;