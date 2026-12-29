package com.semesteros.app

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.AtomicFile
import org.json.JSONObject
import java.io.File
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

/**
 * Deterministic local study reminders backed by AlarmManager + NotificationManager.
 * Zero network, zero LLM, strictly reads local semester-state.json.
 */
object Reminders {
    const val CHANNEL_STUDY = "semesteros_study"
    const val CHANNEL_DEADLINES = "semesteros_deadlines"
    const val ACTION_DAILY = "com.semesteros.app.ACTION_REMINDER_DAILY"
    const val ACTION_WEEKEND = "com.semesteros.app.ACTION_REMINDER_WEEKEND"
    private const val REQ_DAILY = 4001
    private const val REQ_WEEKEND = 4002
    private const val NOTIF_DAILY = 5001
    private const val NOTIF_WEEKEND = 5002
    private const val NOTIF_DEADLINE = 5003
    private const val NOTIF_TEST = 5099

    fun ensureChannels(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        val study = NotificationChannel(
            CHANNEL_STUDY,
            "Study & Recall Reminders",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "Daily active-recall due counts and weekend checkpoint prompts."
        }
        val deadlines = NotificationChannel(
            CHANNEL_DEADLINES,
            "Exams & Deadlines",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Upcoming exams, overdue assignments, and scheduled study blocks."
        }
        nm.createNotificationChannel(study)
        nm.createNotificationChannel(deadlines)
    }

    fun isPermissionGranted(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= 33) {
            context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    fun statusJson(context: Context): JSONObject {
        val nm = context.getSystemService(NotificationManager::class.java)
        val granted = isPermissionGranted(context)
        val enabled = nm?.areNotificationsEnabled() ?: false
        return JSONObject()
            .put("supported", true)
            .put("granted", granted)
            .put("enabled", enabled)
            .put("needsPermission", Build.VERSION.SDK_INT >= 33 && !granted)
    }

    private fun readState(context: Context): JSONObject? {
        return try {
            val file = AtomicFile(File(context.filesDir, "semester-state.json"))
            if (!file.baseFile.exists()) return null
            val raw = file.openRead().bufferedReader().use { it.readText() }
            JSONObject(raw)
        } catch (_: Throwable) {
            null
        }
    }

    private fun parseTime(value: String?, fallbackHour: Int, fallbackMinute: Int): LocalTime {
        if (value.isNullOrBlank()) return LocalTime.of(fallbackHour, fallbackMinute)
        return try {
            val parts = value.trim().split(":")
            val h = parts.getOrNull(0)?.toInt()?.coerceIn(0, 23) ?: fallbackHour
            val m = parts.getOrNull(1)?.toInt()?.coerceIn(0, 59) ?: fallbackMinute
            LocalTime.of(h, m)
        } catch (_: Throwable) {
            LocalTime.of(fallbackHour, fallbackMinute)
        }
    }

    private fun resolveZone(settings: JSONObject?): ZoneId {
        val tz = settings?.optString("timezone")?.trim().orEmpty()
        return if (tz.isNotEmpty()) {
            runCatching { ZoneId.of(tz) }.getOrElse { ZoneId.systemDefault() }
        } else {
            ZoneId.systemDefault()
        }
    }

    private fun pendingIntent(context: Context, action: String, reqCode: Int): PendingIntent {
        val intent = Intent(context, ReminderReceiver::class.java).apply { this.action = action }
        return PendingIntent.getBroadcast(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun openTabIntent(context: Context, tab: String, reqCode: Int): PendingIntent {
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("open_tab", tab)
        }
        return PendingIntent.getActivity(
            context,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    fun scheduleAll(context: Context) {
        ensureChannels(context)
        val alarm = context.getSystemService(AlarmManager::class.java) ?: return
        val state = readState(context)
        val settings = state?.optJSONObject("settings")
        val rem = settings?.optJSONObject("reminders")
        val zone = resolveZone(settings)
        val now = ZonedDateTime.now(zone)

        val dailyEnabled = rem?.optBoolean("dailyEnabled", false) == true ||
            rem?.optBoolean("deadlineEnabled", false) == true
        val weekendEnabled = rem?.optBoolean("weekendEnabled", false) == true

        if (dailyEnabled && isPermissionGranted(context)) {
            val time = parseTime(rem?.optString("dailyTime"), 19, 30)
            var next = now.withHour(time.hour).withMinute(time.minute).withSecond(0).withNano(0)
            if (!next.isAfter(now)) next = next.plusDays(1)
            alarm.setAndAllowWhileIdle(
                AlarmManager.RTC_WAKEUP,
                next.toInstant().toEpochMilli(),
                pendingIntent(context, ACTION_DAILY, REQ_DAILY)
            )
        } else {
            alarm.cancel(pendingIntent(context, ACTION_DAILY, REQ_DAILY))
        }

        if (weekendEnabled && isPermissionGranted(context)) {
            val time = parseTime(rem?.optString("weekendTime"), 10, 0)
            val weekendDayInt = settings?.optInt("weekendDay", 6) ?: 6 // 6 = Sat, 0 = Sun
            val targetDay = if (weekendDayInt == 0) DayOfWeek.SUNDAY else DayOfWeek.SATURDAY
            var next = now.withHour(time.hour).withMinute(time.minute).withSecond(0).withNano(0)
            while (next.dayOfWeek != targetDay || !next.isAfter(now)) {
                next = next.plusDays(1)
            }
            alarm.setAndAllowWhileIdle(
                AlarmManager.RTC_WAKEUP,
                next.toInstant().toEpochMilli(),
                pendingIntent(context, ACTION_WEEKEND, REQ_WEEKEND)
            )
        } else {
            alarm.cancel(pendingIntent(context, ACTION_WEEKEND, REQ_WEEKEND))
        }
    }

    private fun post(
        context: Context,
        id: Int,
        channel: String,
        title: String,
        body: String,
        tab: String,
        highPriority: Boolean = false
    ) {
        if (!isPermissionGranted(context)) return
        ensureChannels(context)
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        if (!nm.areNotificationsEnabled()) return
        val notification = Notification.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_stat_reminder)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setContentIntent(openTabIntent(context, tab, id))
            .setAutoCancel(true)
            .setPriority(if (highPriority) Notification.PRIORITY_HIGH else Notification.PRIORITY_DEFAULT)
            .build()
        nm.notify(id, notification)
    }

    fun sendTest(context: Context): Boolean {
        if (!isPermissionGranted(context)) return false
        post(
            context,
            NOTIF_TEST,
            CHANNEL_STUDY,
            "SemesterOS reminders active",
            "Local offline notifications are working. No cloud or model required.",
            "today"
        )
        return true
    }

    fun fireDaily(context: Context) {
        val state = readState(context)
        if (state != null) {
            val settings = state.optJSONObject("settings")
            val rem = settings?.optJSONObject("reminders")
            val zone = resolveZone(settings)
            val today = LocalDate.now(zone)
            val todayStr = today.format(DateTimeFormatter.ISO_LOCAL_DATE)

            if (rem?.optBoolean("dailyEnabled", false) == true) {
                val cards = state.optJSONArray("cards")
                var dueCount = 0
                if (cards != null) {
                    for (i in 0 until cards.length()) {
                        val c = cards.optJSONObject(i) ?: continue
                        val due = c.optString("due")
                        if (due.isBlank() || due <= todayStr) dueCount++
                    }
                }
                if (dueCount > 0) {
                    val label = if (dueCount == 1) "1 recall card is due" else "$dueCount recall cards are due"
                    post(
                        context,
                        NOTIF_DAILY,
                        CHANNEL_STUDY,
                        "Active recall check-in",
                        "$label today. A short session locks in retention.",
                        "recall"
                    )
                }
            }

            if (rem?.optBoolean("deadlineEnabled", false) == true) {
                val daysAhead = (rem.optInt("deadlineDays", 2)).coerceIn(0, 14)
                val cutoff = today.plusDays(daysAhead.toLong()).format(DateTimeFormatter.ISO_LOCAL_DATE)
                val tasks = state.optJSONArray("tasks")
                val upcoming = mutableListOf<String>()
                var overdue = 0
                if (tasks != null) {
                    for (i in 0 until tasks.length()) {
                        val t = tasks.optJSONObject(i) ?: continue
                        if (t.optBoolean("done", false)) continue
                        val due = t.optString("due")
                        if (due.isBlank()) continue
                        if (due < todayStr) {
                            overdue++
                        } else if (due <= cutoff) {
                            val title = t.optString("title").take(60)
                            val kind = t.optString("kind", "task")
                            val prefix = if (kind == "exam") "Exam: " else ""
                            val whenLabel = if (due == todayStr) "today" else due
                            upcoming.add("$prefix$title ($whenLabel)")
                        }
                    }
                }
                if (overdue > 0 || upcoming.isNotEmpty()) {
                    val parts = mutableListOf<String>()
                    if (overdue > 0) parts.add("$overdue overdue")
                    if (upcoming.isNotEmpty()) parts.add(upcoming.take(3).joinToString(" · "))
                    post(
                        context,
                        NOTIF_DEADLINE,
                        CHANNEL_DEADLINES,
                        "Upcoming academic deadlines",
                        parts.joinToString(" — "),
                        "calendar",
                        highPriority = true
                    )
                }
            }
        }
        // Reschedule the next daily occurrence deterministically
        scheduleAll(context)
    }

    fun fireWeekend(context: Context) {
        val state = readState(context)
        if (state != null) {
            val settings = state.optJSONObject("settings")
            val rem = settings?.optJSONObject("reminders")
            if (rem?.optBoolean("weekendEnabled", false) == true) {
                val cardCount = state.optJSONArray("cards")?.length() ?: 0
                val body = if (cardCount > 0) {
                    "Run your prioritized offline weekly drill (up to 15 cards) to lock in this week's classes."
                } else {
                    "Review this week's topics and add recall cards for your weekly drill."
                }
                post(
                    context,
                    NOTIF_WEEKEND,
                    CHANNEL_STUDY,
                    "Weekend active-recall checkpoint",
                    body,
                    "recall"
                )
            }
        }
        scheduleAll(context)
    }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Reminders.ACTION_DAILY -> Reminders.fireDaily(context)
            Reminders.ACTION_WEEKEND -> Reminders.fireWeekend(context)
        }
    }
}
