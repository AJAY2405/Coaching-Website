// import mongoose from "mongoose";

// const aiTestResultSchema = new mongoose.Schema(
//   {
//     test: { type: mongoose.Schema.Types.ObjectId, ref: "AiTest", required: true },
//     student: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
//     answers: [{ type: String, default: null }],
//     score: { type: Number, required: true },
//     total: { type: Number, required: true },
//     percentage: { type: Number, required: true },
//   },
//   { timestamps: true }
// );

// export default mongoose.model("AiTestResult", aiTestResultSchema);



import mongoose from "mongoose";

const aiTestResultSchema = new mongoose.Schema(
  {
    test: { type: mongoose.Schema.Types.ObjectId, ref: "AiTest", required: true },
    student: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    answers: [{ type: String, default: null }],
    score: { type: Number, required: true },
    total: { type: Number, required: true },
    percentage: { type: Number, required: true },

    // ---------- Timed exam + anti-cheat data ----------
    timeTakenSeconds: { type: Number, default: null }, // how long the student took
    tabSwitchCount: { type: Number, default: 0 },      // how many times they left the tab
    tabSwitchLog: { type: [Date], default: [] },       // time of each tab switch
    submissionReason: {
      type: String,
      enum: ["manual", "time_up", "tab_switch_limit"], // how the test ended
      default: "manual",
    },
  },
  { timestamps: true }
);

export default mongoose.model("AiTestResult", aiTestResultSchema);