package com.anodos.app

import android.app.Activity
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Shader
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.text.Layout
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import android.widget.RemoteViews
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.io.File
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

internal object AnodosDevice {
  private const val focus = "com.anodos.app.FocusLauncher"
  private const val contest = "com.anodos.app.ContestLauncher"

  fun store(context: Context) = context.getSharedPreferences("anodos_device", Context.MODE_PRIVATE)
  fun saved(context: Context, key: String): JSONObject = try {
    JSONObject(store(context).getString(key, "{}") ?: "{}")
  } catch (_: Exception) {
    JSONObject()
  }

  fun contestNow(state: JSONObject, now: Long = System.currentTimeMillis()): Boolean {
    when (state.optString("identity")) {
      "focus" -> return false
      "contest" -> return true
    }
    val ranges = state.optJSONArray("windows") ?: return state.optBoolean("contest")
    for (i in 0 until ranges.length()) {
      val range = ranges.optJSONArray(i) ?: continue
      if (now >= range.optLong(0) && now <= range.optLong(1)) return true
    }
    return false
  }

  fun light(context: Context, state: JSONObject): Boolean = when (state.optString("appearance")) {
    "light" -> true
    "system" -> (context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) != Configuration.UI_MODE_NIGHT_YES
    else -> false
  }

  fun seedWindow(activity: Activity) {
    // Observe insets on a sibling so React Native still receives the original IME events.
    val window = activity.window
    val content = activity.findViewById<android.view.View>(android.R.id.content)
    val decor = window.decorView as android.view.ViewGroup
    val strip = object: android.view.View(activity) {
      override fun onConfigurationChanged(config: Configuration) {
        super.onConfigurationChanged(config)
        post { requestApplyInsets() }
      }
      override fun onWindowFocusChanged(focused: Boolean) {
        super.onWindowFocusChanged(focused)
        if (focused) requestApplyInsets()
      }
    }
    strip.importantForAccessibility = android.view.View.IMPORTANT_FOR_ACCESSIBILITY_NO
    decor.addView(strip, android.widget.FrameLayout.LayoutParams(-1, 0, android.view.Gravity.BOTTOM))
    fun reveal() {
      val field = activity.currentFocus as? android.widget.EditText ?: return
      field.post {
        if (field.hasFocus()) field.requestRectangleOnScreen(android.graphics.Rect(0, 0, field.width,
          field.height + (76 * field.resources.displayMetrics.density).toInt()), true)
      }
    }
    var previous = -1
    content.viewTreeObserver.addOnGlobalFocusChangeListener { _, focus ->
      if (previous > 0 && focus is android.widget.EditText) reveal()
    }
    androidx.core.view.ViewCompat.setOnApplyWindowInsetsListener(strip) { _, insets ->
      val ime = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.ime()).bottom
      val nav = insets.getInsets(androidx.core.view.WindowInsetsCompat.Type.navigationBars()).bottom
      val lightBar = Build.VERSION.SDK_INT >= 26 &&
        (activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) != Configuration.UI_MODE_NIGHT_YES
      val controller = androidx.core.view.WindowCompat.getInsetsController(window,decor)
      if (controller.isAppearanceLightNavigationBars != lightBar) controller.isAppearanceLightNavigationBars = lightBar
      strip.setBackgroundColor(if (lightBar) Color.rgb(249,249,249) else Color.rgb(18,18,18))
      val height = if (ime > 0) 0 else nav
      if (strip.layoutParams.height != height) strip.layoutParams = strip.layoutParams.apply { this.height = height }
      if (ime != previous) {
        previous = ime
        content.setPadding(0,0,0,ime)
        if (ime > 0) content.post { reveal() }
      }
      insets
    }
    strip.requestApplyInsets()
    val state = saved(activity, "appearance")
    activity.window.setBackgroundDrawable(ColorDrawable(palette(contestNow(state), light(activity, state))[0]))
  }

  fun syncLauncher(context: Context, isContest: Boolean) {
    if (Build.VERSION.SDK_INT < 33) return
    val active = ComponentName(context, if (isContest) contest else focus)
    val inactive = ComponentName(context, if (isContest) focus else contest)
    val manager = context.packageManager
    val on = PackageManager.COMPONENT_ENABLED_STATE_ENABLED
    val off = PackageManager.COMPONENT_ENABLED_STATE_DISABLED
    if (manager.getComponentEnabledSetting(active) == on && manager.getComponentEnabledSetting(inactive) == off) return
    val flags = PackageManager.DONT_KILL_APP
    manager.setComponentEnabledSettings(listOf(
      PackageManager.ComponentEnabledSetting(active, on, flags),
      PackageManager.ComponentEnabledSetting(inactive, off, flags)
    ))
  }

  fun palette(contest: Boolean, light: Boolean): IntArray = when {
    contest && light -> intArrayOf(Color.rgb(255,245,243), Color.rgb(47,16,30), Color.rgb(167,20,56))
    contest -> intArrayOf(Color.rgb(25,14,23), Color.rgb(255,244,240), Color.rgb(255,113,122))
    light -> intArrayOf(Color.rgb(246,245,255), Color.rgb(24,24,49), Color.rgb(48,77,189))
    else -> intArrayOf(Color.rgb(17,17,31), Color.rgb(245,243,255), Color.rgb(166,184,255))
  }

  private val widgetProviders = listOf(StreakCompact::class.java, WeeklyStreak::class.java, ActivityCalendar::class.java)

  fun hasWidgets(context: Context): Boolean {
    val manager = AppWidgetManager.getInstance(context)
    return widgetProviders.any { manager.getAppWidgetIds(ComponentName(context,it)).isNotEmpty() }
  }

  fun refreshWidgets(context: Context) {
    val manager = AppWidgetManager.getInstance(context)
    for (provider in widgetProviders) {
      val ids = manager.getAppWidgetIds(ComponentName(context, provider))
      if (ids.isNotEmpty()) update(context,manager,ids,when(provider){WeeklyStreak::class.java -> "WeeklyStreak"; ActivityCalendar::class.java -> "ActivityCalendar";else -> "StreakCompact"})
    }
  }

  fun update(context: Context, manager: AppWidgetManager, ids: IntArray, kind: String) {
    val snapshot = saved(context, "widget")
    val appearance = saved(context, "appearance")
    val isContest = contestNow(appearance)
    val colors = palette(isContest, light(context, appearance))
    val arabic = snapshot.optString("locale") == "ar"
    val activeDays = snapshot.optJSONArray("days") ?: JSONArray()
    val dates = (0 until activeDays.length()).map { activeDays.optString(it) }.toSet()
    val zone = if(snapshot.optBoolean("deviceZone")) TimeZone.getDefault() else TimeZone.getTimeZone(snapshot.optString("timezone", "UTC"))
    val clock = Calendar.getInstance(zone)
    val dateFormat = java.text.SimpleDateFormat("yyyy-MM-dd", Locale.US).apply { timeZone = zone }
    val today = dateFormat.format(clock.time)
    val age = System.currentTimeMillis() - snapshot.optLong("updatedAt")
    val available = snapshot.optBoolean("hasAccount",snapshot.has("current")) && snapshot.optBoolean("confirmed")
    val history = clock.clone() as Calendar
    val active = today in dates
    if (!active) history.add(Calendar.DATE,-1)
    var streak = 0
    while (dateFormat.format(history.time) in dates && streak < dates.size) {
      streak++
      history.add(Calendar.DATE,-1)
    }
    if (streak > 0 && (snapshot.optString("today") == today ||
        snapshot.optString("today") == dateFormat.format((clock.clone() as Calendar).apply { add(Calendar.DATE,-1) }.time) &&
        snapshot.optString("today") in dates)) streak = maxOf(streak,snapshot.optInt("current"))
    val counts = snapshot.optJSONObject("counts") ?: JSONObject()
    fun tr(en:String,ar:String) = if(arabic) ar else en
    fun span(n:Int):String = if(!arabic) "$n "+if(n==1) "day" else "days" else when(n) {
      1 -> "يوم واحد"
      2 -> "يومان"
      in 3..10 -> "$n أيام"
      else -> "$n يوماً"
    }
    val weekly = kind=="WeeklyStreak"
    val calendar = kind=="ActivityCalendar"
    val daily = !weekly && !calendar
    val route = if (!available) "" else if(calendar) "calendar" else if(weekly) "analytics" else "train"
    val scheme = snapshot.optString("scheme", if(context.packageName.endsWith(".living")) "anodos-living" else "anodos")
    val intent = Intent(Intent.ACTION_VIEW,android.net.Uri.parse("$scheme:///$route"),context,MainActivity::class.java)
    val title = when {
      daily -> tr("Daily streak","سلسلة التدريب")
      weekly -> tr("This week","حصيلة الأسبوع")
      else -> tr("Last 28 days","آخر 28 يوماً")
    }
    val lightMode = light(context,appearance)
    val accent = colors[2]
    val ink = colors[1]
    val surface = colors[0]
    val mint = if(lightMode) 0xff00765b.toInt() else 0xff60e5c2.toInt()
    val track = Color.argb(if(lightMode) 29 else 41,Color.red(accent),Color.green(accent),Color.blue(accent))
    val weekOffset = (clock.get(Calendar.DAY_OF_WEEK)+5)%7
    val days = List(if(weekly) 7 else 28) { i ->
      val d=(clock.clone() as Calendar).apply { add(Calendar.DATE,i-if(weekly) weekOffset else 27) }
      val key=dateFormat.format(d.time)
      Triple(key,counts.optInt(key,if(key in dates) 1 else 0),d.get(Calendar.DAY_OF_MONTH))
    }
    val total = days.sumOf { it.second }
    val target = snapshot.optInt("target")
    val best = snapshot.optInt("best")
    val rating = snapshot.optInt("rating")
    val hasCounts = snapshot.has("counts")
    val offline = age !in 0..86_400_000L || snapshot.optBoolean("cached")
    for(id in ids){
      val options=manager.getAppWidgetOptions(id)
      val wide=context.resources.configuration.orientation==Configuration.ORIENTATION_LANDSCAPE
      val w=options.getInt(if(wide) AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH else AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH,if(daily) 146 else 310).coerceIn(86,560).toFloat()
      val h=options.getInt(if(wide) AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT else AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT,if(calendar) 196 else 135).coerceIn(82,420).toFloat()
      // Bound bitmap traffic across launcher processes. All coordinates below are dp.
      val density=minOf(context.resources.displayMetrics.density, kotlin.math.sqrt(320000f/(w*h)))
      val image=Bitmap.createBitmap((w*density).toInt(),(h*density).toInt(),Bitmap.Config.ARGB_8888)
      val c=Canvas(image)
      c.scale(density,density)
      val paint=TextPaint(Paint.ANTI_ALIAS_FLAG)
      val labels=mutableListOf<String>()
      val pad=minOf(17f,w*.072f,h*.09f)
      val inner=w-2*pad
      fun x(n:Float)=if(arabic) w-n else n
      fun rect(a:Float,b:Float,r:Float,d:Float,rad:Float,color:Int){
        paint.color=color
        c.drawRoundRect(minOf(x(a),x(r)),b,maxOf(x(a),x(r)),d,rad,rad,paint)
      }
      fun text(value:String,start:Float,y:Float,max:Float,size:Float,color:Int=ink,bold:Boolean=false,center:Boolean=false){
        if(max<3 || value.isBlank())return
        labels.add(value)
        paint.typeface=Typeface.create("sans-serif",if(bold) Typeface.BOLD else Typeface.NORMAL)
        paint.textSize=size*context.resources.configuration.fontScale.coerceIn(.9f,1.16f)
        paint.textSize*=minOf(1f,max/paint.measureText(value)).coerceAtLeast(.7f)
        paint.color=color
        paint.textAlign=if(center) Paint.Align.CENTER else if(arabic) Paint.Align.RIGHT else Paint.Align.LEFT
        val line=android.text.TextUtils.ellipsize(value,paint,max,android.text.TextUtils.TruncateAt.END).toString()
        c.drawText(line,x(start),y-(paint.ascent()+paint.descent())/2,paint)
      }
      val rad=minOf(24f,h*.18f)
      rect(0f,0f,w,h,rad,surface)
      paint.shader=LinearGradient(0f,0f,w,h,track,Color.TRANSPARENT,Shader.TileMode.CLAMP)
      c.drawRoundRect(0f,0f,w,h,rad,rad,paint)
      paint.shader=null
      val head=if(calendar) minOf(16f,h*.078f) else minOf(16f,h*.104f)
      val top=if(calendar) h*.095f else pad+head*.43f
      val mark=head*1.16f
      // Rising steps identify ANODOS in both brand palettes.
      for(i in 0..2) rect(pad+i*mark*.34f,top+mark*(.04f-i*.23f),pad+mark*(i*.34f+.22f),top+mark*.43f,2f,if(i==2) mint else accent)
      text(title,pad+mark*1.36f,top,inner-mark*1.36f-if(offline&&available&&!daily) 60f else 0f,head,ink,true)
      if(offline&&available&&!daily)text(tr("Saved","محفوظ"),w-pad-25,top,50f,11f,accent,false,true)
      if(!available){
        text(if(snapshot.optBoolean("hasAccount")) tr("Refresh activity","حدّث سجلّك") else tr("Add a profile","أضف حسابك"),w/2,h*.52f,inner,minOf(22f,h*.15f),accent,true,true)
        text(tr("Open ANODOS","افتح أنودوس"),w/2,h*.78f,inner,13f,ink,false,true)
      }else if(daily){
        val center=h*.48f
        val badge=minOf(h*.36f,inner*.41f)
        val cx=w/2
        val radius=badge*.5f
        paint.style=Paint.Style.STROKE
        paint.strokeCap=Paint.Cap.ROUND
        paint.strokeWidth=badge*.087f
        paint.color=track
        c.drawCircle(cx,center,radius,paint)
        paint.color=if(active) mint else accent
        if(active || streak>0)c.drawArc(cx-radius,center-radius,cx+radius,center+radius,-90f,if(active) 360f else 360f*streak/maxOf(best,streak),false,paint)
        paint.style=Paint.Style.FILL
        text(if(streak>0) "$streak" else "+",cx,center,badge*.78f,badge*.54f,if(active) mint else accent,true,true)
        val caption=when{
          offline -> tr("Saved activity","آخر نشاط محفوظ")
          active -> tr("Practised today","تدرّبت اليوم")
          streak>0 -> tr("Keep it going","واصل التدريب")
          else -> tr("Start today","ابدأ اليوم")
        }
        text(caption,cx,h*.783f,inner,minOf(16f,h*.113f),ink,true,true)
        text(if(best>0) tr("Longest: "+span(best),"أطول سلسلة: "+span(best)) else tr("Solve one problem","حلّ مسألة واحدة"),cx,h*.915f,inner,minOf(13f,h*.095f),accent,false,true)
      }else if(weekly){
        val n=if(hasCounts) tr("$total solved","المسائل المحلولة: $total") else span(days.count{it.second>0})
        val end=if(target>0 && hasCounts) tr("Goal: $target","الهدف: $target") else tr("Active: "+days.count{it.second>0}+"/7","أيام النشاط: "+days.count{it.second>0}+"/7")
        text(n,pad,h*.339f,inner*.60f,minOf(22f,h*.153f),accent,true)
        text(end,pad+inner*.62f,h*.339f,inner*.38f,minOf(14f,h*.11f),ink)
        val names=if(arabic) listOf("ن","ث","ر","خ","ج","س","ح") else listOf("M","T","W","T","F","S","S")
        val peak=maxOf(1,days.maxOf{it.second})
        for(i in 0..6){
          val mid=pad+inner*(i+.5f)/7
          val half=inner/23
          val base=h*.76f
          rect(mid-half,h*.47f,mid+half,base,half*.5f,track)
          val value=days[i].second
          if(value>0)rect(mid-half,base-maxOf(3f,h*.29f*value/peak),mid+half,base,half*.5f,if(i==weekOffset) mint else accent)
          text(names[i],mid,h*.878f,inner/7,minOf(14f,h*.11f),if(i==weekOffset) mint else ink,true,true)
        }
      }else{
        val line=if(hasCounts) tr("$total solved","المسائل المحلولة: $total") else span(days.count{it.second>0})
        text(line,pad,h*.231f,inner*.6f,minOf(21f,h*.09f),accent,true)
        text(tr("Active: ","أيام النشاط: ")+days.count{it.second>0},pad+inner*.64f,h*.231f,inner*.36f,minOf(14f,h*.075f))
        val cell=inner/7
        val high=h*.38f/4
        days.forEachIndexed { i,d ->
          val mid=pad+(i%7+.5f)*cell
          val y=h*.322f+(i/7+.5f)*high
          val fill=when{ d.second==0->track;d.second>=3->mint;else->accent }
          rect(mid-cell*.45f,y-high*.43f,mid+cell*.45f,y+high*.43f,high*.19f,fill)
          text(d.third.toString(),mid,y,cell*.8f,minOf(14f,high*.58f),if(d.second>0)surface else ink,i==27,true)
          if(i==27)rect(mid-cell*.3f,y+high*.42f,mid+cell*.3f,y+high*.52f,1f,mint)
        }
        val next=snapshot.optInt("next")
        val rank=if(rating>0) "$rating  ·  "+snapshot.optString("rank") else tr("Unrated","غير مصنّف")
        text(rank,pad,h*.805f,inner*if(next>0) .70f else 1f,minOf(17f,h*.084f),ink,true)
        if(next>0){
          text(tr("Next ","التالي ")+next,pad+inner*.72f,h*.805f,inner*.28f,minOf(14f,h*.07f),accent)
          rect(pad,h*.902f,w-pad,h*.936f,5f,track)
          rect(pad,h*.902f,pad+inner*snapshot.optDouble("fraction",0.0).toFloat().coerceIn(0f,1f),h*.936f,5f,mint)
        }
      }
      val views=RemoteViews(context.packageName,R.layout.anodos_widget)
      views.setImageViewBitmap(R.id.anodos_widget_root,image)
      views.setContentDescription(R.id.anodos_widget_root,labels.joinToString(" · "))
      views.setOnClickPendingIntent(R.id.anodos_widget_root,PendingIntent.getActivity(context,id,intent,PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
      manager.updateAppWidget(id,views)
    }
  }
}

private fun refreshForSystemEvent(provider:AppWidgetProvider,context:Context,intent:Intent) {
  if(intent.action in listOf(Intent.ACTION_TIMEZONE_CHANGED,Intent.ACTION_DATE_CHANGED,Intent.ACTION_MY_PACKAGE_REPLACED,Intent.ACTION_BOOT_COMPLETED)){
    val manager=AppWidgetManager.getInstance(context)
    val ids=manager.getAppWidgetIds(ComponentName(context,provider.javaClass))
    if(ids.isNotEmpty()) provider.onUpdate(context,manager,ids)
  }
}

class StreakCompact : AppWidgetProvider() {
  override fun onUpdate(context:Context,manager:AppWidgetManager,ids:IntArray) =
    AnodosDevice.update(context,manager,ids,"StreakCompact")
  override fun onAppWidgetOptionsChanged(context:Context,manager:AppWidgetManager,id:Int,options:android.os.Bundle) =
    onUpdate(context,manager,intArrayOf(id))
  override fun onReceive(context:Context,intent:Intent){
    super.onReceive(context,intent)
    refreshForSystemEvent(this,context,intent)
  }
}

class WeeklyStreak : AppWidgetProvider() {
  override fun onUpdate(context:Context,manager:AppWidgetManager,ids:IntArray) =
    AnodosDevice.update(context,manager,ids,"WeeklyStreak")
  override fun onAppWidgetOptionsChanged(context:Context,manager:AppWidgetManager,id:Int,options:android.os.Bundle) =
    onUpdate(context,manager,intArrayOf(id))
  override fun onReceive(context:Context,intent:Intent){
    super.onReceive(context,intent)
    refreshForSystemEvent(this,context,intent)
  }
}

class ActivityCalendar : AppWidgetProvider() {
  override fun onUpdate(context:Context,manager:AppWidgetManager,ids:IntArray) =
    AnodosDevice.update(context,manager,ids,"ActivityCalendar")
  override fun onAppWidgetOptionsChanged(context:Context,manager:AppWidgetManager,id:Int,options:android.os.Bundle) =
    onUpdate(context,manager,intArrayOf(id))
  override fun onReceive(context:Context,intent:Intent){
    super.onReceive(context,intent)
    refreshForSystemEvent(this,context,intent)
  }
}

class AnodosDevicePackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> = listOf(AnodosDeviceModule(context))
  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}

private class AnodosDeviceModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  @ReactMethod(isBlockingSynchronousMethod = true)
  fun elapsedMs(): Double = android.os.SystemClock.elapsedRealtime().toDouble()

  private val worker = Executors.newSingleThreadExecutor()
  private val cards = File(context.cacheDir,"anodos-cards")
  private var pendingSave: Pair<File,Promise>? = null
  private val saveRequest = 3261

  init {
    context.addActivityEventListener(object : BaseActivityEventListener() {
      override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != saveRequest) return
        val (source,promise) = pendingSave ?: return
        pendingSave = null
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null) { promise.resolve(false); return }
        worker.execute {
          try {
            context.contentResolver.openOutputStream(uri)?.use { output ->
              source.inputStream().use { input -> input.copyTo(output) }
            } ?: error("Destination unavailable")
            promise.resolve(true)
          } catch (error: Exception) { promise.reject("SAVE_IMAGE",error) }
        }
      }
    })
  }
  override fun getName() = "AnodosDevice"

  @ReactMethod
  @Suppress("DEPRECATION")
  fun isFirstInstall(promise: Promise) {
    try {
      val info = context.packageManager.getPackageInfo(context.packageName, 0)
      promise.resolve(info.firstInstallTime > 0 && info.firstInstallTime == info.lastUpdateTime)
    } catch (_: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun getAppearance(promise: Promise) {
    val state = AnodosDevice.saved(context,"appearance")
    promise.resolve(if (AnodosDevice.contestNow(state)) "contest" else "focus")
  }

  @ReactMethod
  fun setAppearance(json: String, promise: Promise) {
    try {
      val state = JSONObject(json)
      AnodosDevice.store(context).edit().putString("appearance",json).apply()
      AnodosDevice.syncLauncher(context,AnodosDevice.contestNow(state))
      AnodosDevice.refreshWidgets(context)
      promise.resolve(true)
    } catch (error: Exception) { promise.reject("APPEARANCE",error) }
  }

  @ReactMethod
  fun hasWidgets(promise: Promise) = promise.resolve(AnodosDevice.hasWidgets(context))

  @ReactMethod
  fun setWidget(json: String, promise: Promise) {
    val store = AnodosDevice.store(context)
    if (store.getString("widget", null) != json) {
      store.edit().putString("widget",json).apply()
      AnodosDevice.refreshWidgets(context)
    }
    promise.resolve(true)
  }

  @ReactMethod
  fun renderCard(json: String, promise: Promise) {
    worker.execute {
      try {
        val model = JSONObject(json)
        val portrait = model.optBoolean("portrait")
        val badge = model.optBoolean("badge")
        val height = if (portrait) 1920 else 1080
        val contest = model.optString("spectrum") == "contest"
        val palette = AnodosDevice.palette(contest,model.optBoolean("light"))
        val arabic = model.optBoolean("rtl")
        val bitmap = Bitmap.createBitmap(1080,height,Bitmap.Config.ARGB_8888)
        try {
          val canvas = Canvas(bitmap)
          canvas.drawColor(palette[0])
          fun accent(alpha: Int): Int = (palette[2] and 0x00ffffff) or (alpha shl 24)
          val sweep = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            shader = LinearGradient(70f, 50f, 1030f, height.toFloat(), accent(52), accent(0), Shader.TileMode.CLAMP)
          }
          canvas.drawRoundRect(42f, 42f, 1038f, height-42f, 48f, 48f, sweep)
          val border = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = accent(55); strokeWidth = 2f; style = Paint.Style.STROKE
          }
          canvas.drawRoundRect(42f, 42f, 1038f, height-42f, 48f, 48f, border)
          val arc = Path().apply {
            moveTo(42f, height*0.77f)
            cubicTo(285f, height*0.73f, 775f, height*0.57f, 1038f, height*0.46f)
            moveTo(42f, height*0.82f)
            cubicTo(445f, height*0.78f, 815f, height*0.61f, 1038f, height*0.53f)
          }
          canvas.drawPath(arc, border.apply { color = accent(37) })
          val logo = BitmapFactory.decodeResource(context.resources,if (contest) R.drawable.anodos_contest_mark else R.drawable.anodos_focus_mark)
          val logoBox = if (badge) {
            val top = if (portrait) 290 else 111
            val size = if (portrait) 337 else 235
            val left = 540-size/2
            android.graphics.Rect(left,top,left+size,top+size)
          } else android.graphics.Rect(72,86,210,224)
          try { canvas.drawBitmap(logo,null,logoBox,Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)) }
          finally { logo.recycle() }
          fun text(value: String, y: Int, size: Float, color: Int, bold: Boolean = false, centered: Boolean = badge): Int {
            val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
              textSize = size
              this.color = color
              typeface = Typeface.create("sans-serif",if (bold) Typeface.BOLD else Typeface.NORMAL)
            }
            val text = StaticLayout.Builder.obtain(value,0,value.length,paint,936)
              .setTextDirection(if (arabic) TextDirectionHeuristics.FIRSTSTRONG_RTL else TextDirectionHeuristics.FIRSTSTRONG_LTR)
              .setAlignment(if (centered) Layout.Alignment.ALIGN_CENTER else Layout.Alignment.ALIGN_NORMAL).setMaxLines(2).setEllipsize(android.text.TextUtils.TruncateAt.END).build()
            canvas.save(); canvas.translate(72f,y.toFloat()); text.draw(canvas); canvas.restore()
            return text.height
          }
          val wordmarkY = if (badge) logoBox.bottom+(if (portrait) 34 else 18) else 247
          text("ANODOS",wordmarkY,38f,palette[2],true)
          val titleY = wordmarkY+(if (portrait) 95 else 73)
          var y = titleY + text(model.optString("title"),titleY,if (portrait) 68f else 59f,palette[1],true) + 19
          val stats = model.optJSONArray("stats") ?: JSONArray()
          for (i in 0 until minOf(stats.length(),6)) y += text(stats.optString(i),y,37f,palette[1]) + if (portrait) 28 else 12
          val points = model.optJSONArray("rating") ?: JSONArray()
          if (points.length() >= 2 && y < height-250) {
            val ratings = (0 until points.length()).map { points.optDouble(it,0.0) }
            val range = ((ratings.maxOrNull() ?: 0.0) - (ratings.minOrNull() ?: 0.0)).coerceAtLeast(1.0)
            val low = ratings.minOrNull() ?: 0.0
            val chartHeight = if (portrait) 250f else 100f
            val remaining = height-y-200f
            val fittedHeight = chartHeight.coerceAtMost(remaining-24f)
            y += if (portrait) 52 else 7
            val line = Path()
            ratings.forEachIndexed { i, number ->
              val x = 76f + 928f*i/(ratings.size-1)
              val pointY = y+fittedHeight+16f-((number-low)/range*fittedHeight).toFloat()
              if (i == 0) line.moveTo(x,pointY) else line.lineTo(x,pointY)
            }
            canvas.drawPath(line,Paint(Paint.ANTI_ALIAS_FLAG).apply { color=palette[2]; strokeWidth=7f; style=Paint.Style.STROKE })
          }
          text("THINK · SOLVE · ASCEND",height-108,30f,palette[2],true)
          cards.mkdirs()
          cards.listFiles()?.filter { it.lastModified() < System.currentTimeMillis()-3_600_000 }?.forEach { it.delete() }
          val file = File.createTempFile("ANODOS-",".png",cards)
          file.outputStream().use { check(bitmap.compress(Bitmap.CompressFormat.PNG,100,it)) }
          promise.resolve(android.net.Uri.fromFile(file).toString())
        } finally { bitmap.recycle() }
      } catch (error: Exception) { promise.reject("RENDER_IMAGE",error) }
    }
  }

  @ReactMethod
  fun saveCard(uri: String, promise: Promise) {
    val file = File(android.net.Uri.parse(uri).path ?: "")
    val activity = context.currentActivity
    if (activity == null || file.parentFile != cards || !file.isFile || pendingSave != null) {
      promise.reject("SAVE_IMAGE","Image unavailable")
      return
    }
    pendingSave = file to promise
    activity.runOnUiThread {
      try {
        activity.startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
          type = "image/png"
          addCategory(Intent.CATEGORY_OPENABLE)
          putExtra(Intent.EXTRA_TITLE,"ANODOS-Progress.png")
        },saveRequest)
      } catch (error: Exception) {
        pendingSave = null
        promise.reject("SAVE_IMAGE",error)
      }
    }
  }
}
