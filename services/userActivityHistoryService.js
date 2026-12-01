const UserActivityLog = require('../models/userActivityLog');
const CrewActivity = require('../models/crewActivity');
const RegularCrew = require('../models/regularCrew');
const InstantCrew = require('../models/instantCrew');

const userIdString = value => String(value?._id || value);
const crewKind = value => value === 'regular' || value === 'regularCrew' ? 'regular' : 'instant';

async function recordActivity(data, options = {}) {
    const record = {
        ...data,
        sourceId: data.sourceId || null,
        activityTitle: data.activityTitle || '',
        scheduledAt: data.scheduledAt || null,
        checkedInAt: data.checkedInAt || null,
        attendanceStatus: data.attendanceStatus || null,
        location: data.location || {}
    };
    return UserActivityLog.findOneAndUpdate(
        { userId: record.userId, sourceKey: record.sourceKey },
        { $setOnInsert: record },
        { upsert: true, new: true, session: options.session || undefined }
    );
}

function makeWorkoutRecord({ userId, crewType, crewId, crewName, sport, sourceId, activityTitle, scheduledAt, checkedInAt, attendanceStatus, location }) {
    const kind = crewKind(crewType);
    const scheduled = new Date(scheduledAt);
    return {
        userId,
        eventType: 'workout',
        crewType: kind,
        crewId,
        crewName: crewName || activityTitle || '모임',
        sport: sport || '',
        eventAt: scheduled,
        sourceId: sourceId || crewId,
        sourceKey: `workout:${kind}:${sourceId || crewId}:${userId}`,
        activityTitle: activityTitle || '',
        scheduledAt: scheduled,
        checkedInAt: checkedInAt || null,
        attendanceStatus,
        location: location || {}
    };
}

function makeCrewRecord({ userId, eventType, crewType, crew, eventAt = new Date(), membershipAt }) {
    const kind = crewKind(crewType);
    const joinedAt = membershipAt ? new Date(membershipAt) : null;
    const happenedAt = new Date(eventAt);
    const keySuffix = eventType === 'crew_joined' || eventType === 'crew_left'
        ? `:${(joinedAt || happenedAt).getTime()}`
        : '';
    return {
        userId,
        eventType,
        crewType: kind,
        crewId: crew._id,
        crewName: crew.title || '이름 없는 모임',
        sport: crew.sport || '',
        eventAt: happenedAt,
        sourceId: crew._id,
        sourceKey: `${eventType}:${kind}:${crew._id}${keySuffix}`,
        location: {
            state: crew.address?.state || '',
            city: crew.address?.city || '',
            detail: crew.address?.detail || ''
        }
    };
}

async function legacyMembershipRecords(userId) {
    const [regularCrews, instantCrews] = await Promise.all([
        RegularCrew.find({ $or: [{ host: userId }, { 'member.memberList.user': userId }] }).lean(),
        InstantCrew.find({ $or: [{ host: userId }, { 'member.memberList.user': userId }] }).lean()
    ]);

    return [
        ...regularCrews.map(crew => {
            const isHost = userIdString(crew.host) === userIdString(userId);
            const membership = crew.member?.memberList?.find(member => userIdString(member.user) === userIdString(userId));
            const eventType = isHost ? 'crew_created' : 'crew_joined';
            const eventAt = isHost ? crew.createdAt : (membership?.joinedAt || crew.createdAt);
            return makeCrewRecord({ userId, eventType, crewType: 'regular', crew, eventAt, membershipAt: isHost ? null : eventAt });
        }),
        ...instantCrews.map(crew => {
            const isHost = userIdString(crew.host) === userIdString(userId);
            const membership = crew.member?.memberList?.find(member => userIdString(member.user) === userIdString(userId));
            const eventType = isHost ? 'crew_created' : 'crew_joined';
            const eventAt = isHost ? crew.createdAt : (membership?.joinedAt || crew.createdAt);
            return makeCrewRecord({ userId, eventType, crewType: 'instant', crew, eventAt, membershipAt: isHost ? null : eventAt });
        })
    ];
}

async function legacyWorkoutRecords(userId) {
    const now = new Date();
    const [activities, instantCrews] = await Promise.all([
        CrewActivity.find({
            $or: [{ teamBlue: userId }, { teamRed: userId }],
            startTime: { $lte: now }
        }).sort({ startTime: -1 }).limit(200).lean(),
        InstantCrew.find({
            meetAt: { $lte: now },
            $or: [{ host: userId }, { 'member.memberList.user': userId }]
        }).sort({ meetAt: -1 }).limit(200).lean()
    ]);

    const regularIds = [...new Set(activities.filter(act => act.crewModel === 'regular').map(act => String(act.crewId)))];
    const instantIds = [...new Set([
        ...activities.filter(act => act.crewModel === 'instant').map(act => String(act.crewId)),
        ...instantCrews.map(crew => String(crew._id))
    ])];
    const [regularCrewDocs, instantCrewDocs] = await Promise.all([
        regularIds.length ? RegularCrew.find({ _id: { $in: regularIds } }).select('title sport address').lean() : [],
        instantIds.length ? InstantCrew.find({ _id: { $in: instantIds } }).select('title sport address').lean() : []
    ]);
    const crewMap = new Map([
        ...regularCrewDocs.map(crew => [`regular:${crew._id}`, crew]),
        ...instantCrewDocs.map(crew => [`instant:${crew._id}`, crew])
    ]);

    const workoutRecords = [];
    for (const activity of activities) {
        const userKey = userIdString(userId);
        const attendance = (activity.attendanceRecords || []).find(record => userIdString(record.user) === userKey);
        const attended = (activity.attender || []).some(id => userIdString(id) === userKey);
        const status = attendance?.status || (attended ? 'present' : activity.attendanceSettledAt ? 'absent' : null);
        if (!status) continue;
        const kind = crewKind(activity.crewModel);
        const crew = crewMap.get(`${kind}:${activity.crewId}`);
        workoutRecords.push(makeWorkoutRecord({
            userId,
            crewType: kind,
            crewId: activity.crewId,
            crewName: crew?.title || activity.title,
            sport: crew?.sport,
            sourceId: activity._id,
            activityTitle: activity.title,
            scheduledAt: activity.startTime,
            checkedInAt: attendance?.checkedInAt,
            attendanceStatus: status,
            location: activity.location
        }));
    }

    for (const crew of instantCrews) {
        const userKey = userIdString(userId);
        const attendance = (crew.attendanceRecords || []).find(record => userIdString(record.user) === userKey);
        const attended = (crew.attender || []).some(id => userIdString(id) === userKey);
        const status = attendance?.status || (attended ? 'present' : crew.attendanceSettledAt ? 'absent' : null);
        if (!status) continue;
        workoutRecords.push(makeWorkoutRecord({
            userId,
            crewType: 'instant',
            crewId: crew._id,
            crewName: crew.title,
            sport: crew.sport,
            sourceId: crew._id,
            activityTitle: crew.title,
            scheduledAt: crew.meetAt,
            checkedInAt: attendance?.checkedInAt,
            attendanceStatus: status,
            location: crew.address
        }));
    }

    return workoutRecords;
}

async function getActivityHistory(userId) {
    const [logs, memberships, workouts] = await Promise.all([
        UserActivityLog.find({ userId }).sort({ eventAt: -1 }).limit(300).lean(),
        legacyMembershipRecords(userId),
        legacyWorkoutRecords(userId)
    ]);

    const history = new Map(logs.map(log => [log.sourceKey, log]));
    for (const record of [...memberships, ...workouts]) {
        if (!history.has(record.sourceKey)) history.set(record.sourceKey, record);
    }
    return [...history.values()]
        .sort((a, b) => new Date(b.eventAt) - new Date(a.eventAt))
        .slice(0, 300);
}

module.exports = { recordActivity, makeCrewRecord, makeWorkoutRecord, getActivityHistory };
