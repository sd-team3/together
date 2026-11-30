const mongoose = require('mongoose');

const userActivityLogSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    eventType: {
        type: String,
        enum: ['crew_created', 'crew_joined', 'workout', 'crew_left'],
        required: true
    },
    crewType: { type: String, enum: ['regular', 'instant'], required: true },
    crewId: { type: mongoose.Schema.Types.ObjectId, required: true },
    crewName: { type: String, required: true },
    sport: { type: String, default: '' },
    eventAt: { type: Date, required: true },
    sourceId: { type: mongoose.Schema.Types.ObjectId, default: null },
    sourceKey: { type: String, required: true },
    activityTitle: { type: String, default: '' },
    scheduledAt: { type: Date, default: null },
    checkedInAt: { type: Date, default: null },
    attendanceStatus: {
        type: String,
        enum: ['present', 'late', 'absent'],
        default: null
    },
    location: {
        state: { type: String, default: '' },
        city: { type: String, default: '' },
        detail: { type: String, default: '' }
    }
}, { timestamps: true });

userActivityLogSchema.index({ userId: 1, eventAt: -1 });
userActivityLogSchema.index({ userId: 1, sourceKey: 1 }, { unique: true });

module.exports = mongoose.model('userActivityLog', userActivityLogSchema);
