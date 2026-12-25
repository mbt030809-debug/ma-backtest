package com.koolon.backtest

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/** 최적값 찾기 계산 중 앱이 백그라운드로 가도 프로세스가 유지되도록 하는 포그라운드 서비스. */
class KeepAliveService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        getSystemService(NotificationManager::class.java)
            .createNotificationChannel(NotificationChannel("sweep", "계산 진행", NotificationManager.IMPORTANCE_LOW))
        // 이미 열린 화면을 그대로 앞으로 가져온다(새로 만들면 계산이 끊긴다)
        val open = PendingIntent.getActivity(this, 1,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = Notification.Builder(this, "sweep")
            .setContentTitle("백테스트 계산 중")
            .setSmallIcon(R.drawable.ic_stat_signal)
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        else startForeground(1, n)
        ready = true
        if (stopAsked) { ready = false; stopSelf(startId) } // 뒤에 온 시작 요청이 있으면 그 요청이 처리될 때 멈춘다
        return START_NOT_STICKY
    }

    /** 최근 앱 목록에서 앱을 밀어 닫으면 계산도 끝나므로 알림을 남기지 않는다. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        stopSelf()
    }

    override fun onDestroy() {
        ready = false
        super.onDestroy()
    }

    /** 켜기·끄기는 화면 스레드에서만 부른다. startForeground 전에 멈추면 앱이 강제 종료되므로, 그때는 멈춤을 예약한다. */
    companion object {
        private var ready = false
        private var stopAsked = false

        fun set(ctx: Context, on: Boolean) {
            val i = Intent(ctx, KeepAliveService::class.java)
            stopAsked = !on
            try {
                if (on) { ready = false; ctx.startForegroundService(i) }
                else if (ready) { ready = false; ctx.stopService(i) }
            } catch (e: Exception) { }
        }
    }
}
