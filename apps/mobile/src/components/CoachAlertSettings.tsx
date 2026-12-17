import { useEffect, useState } from 'react';
import { AppState, Linking, Platform, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getPermissionsAsync } from 'expo-notifications';
import { SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { alertSettingsKey, coachAlertPreferencesChanged, enableCoachAlerts, readCoachAlertPreferences, watchCoachAlertPreferences } from '../lib/coach-alerts';
import { DEFAULT_ALERTS, permissionAction, type CoachAlertPreferences } from '../lib/coach-alert-rules';
import { useI18n } from '../providers/I18nProvider';
import { useTheme } from '../providers/ThemeProvider';
import { ActionButton, SectionHeader, SurfaceCard } from './UiPrimitives';

export function CoachAlertSettings() {
  const { theme } = useTheme();
  const { locale, rtlText, rtlRow } = useI18n();
  const ar = locale === 'ar';
  const [prefs, setPrefs] = useState(DEFAULT_ALERTS);
  const [permission,setPermission]=useState<ReturnType<typeof permissionAction>>('request');
  const [error,setError]=useState(false);
  const [ready, setReady] = useState(false);
  const [invalidTime,setInvalidTime]=useState<{key:string;attempt:number}|null>(null);
  const [working, setWorking] = useState(false);
  useEffect(() => {
    const refresh = () => {
      void readCoachAlertPreferences().then(value => { setPrefs(value); setReady(true); });
      if (Platform.OS === 'android') void getPermissionsAsync().then(value => {setPermission(permissionAction(value.granted,value.canAskAgain)); if(value.granted) setError(false);}).catch(() => {});
    };
    refresh();
    const stop = watchCoachAlertPreferences(refresh);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    return () => { stop(); subscription.remove(); };
  }, []);
  const change = async (next: CoachAlertPreferences) => {
    try {
      await AsyncStorage.setItem(alertSettingsKey,JSON.stringify(next));
      setPrefs(next);
      setError(false);
      coachAlertPreferencesChanged();
    } catch { setError(true); }
  };
  const enable = async () => {
    setWorking(true);
    try {
      if (permission==='settings') {
        await Linking.openSettings();
        return;
      }
      const granted = await enableCoachAlerts(locale);
      const status=await getPermissionsAsync();
      setPermission(permissionAction(status.granted,status.canAskAgain));
      if(granted) await change({...prefs,enabled:true,streak:prefs.training,long:prefs.training,results:prefs.achievements});
      else setError(true);
    } catch { setError(true); }
    finally { setWorking(false); }
  };
  const options = [
    ['training','Practice reminders','تذكيرات التدريب'],
    ['contests','Upcoming contests','المسابقات القادمة'],
    ['achievements','Progress and achievements','التقدّم والإنجازات'],
    ['weekly','Weekly summary','الملخّص الأسبوعي'],
    ['quiet','Quiet hours','ساعات الهدوء'],
    ['privateDetails','Hide notification details','إخفاء تفاصيل الإشعار'],
  ] as const;
  const times = [
    ['quietStart','Quiet hours start','بداية الهدوء'],['quietEnd','Quiet hours end','نهاية الهدوء'],
    ['streakAt','Streak reminder','تذكير بسلسلة التدريب'],
  ] as const;
  if (Platform.OS!=='android') return null;
  return <>
    <SurfaceCard>
      <SectionHeader title={ar ? 'الإشعارات' : 'Notifications'} />
      <Text style={[TYPOGRAPHY.caption,rtlText,{color:theme.colors.textSecondary}]}>
        {ar ? 'اسمح بالإشعارات لتصلك تذكيرات التدريب والمسابقات حتى عند إغلاق التطبيق. قد يؤخّرها النظام.' :
          'Allow notifications for practice and contest reminders when the app is closed. Android may delay delivery.'}
      </Text>
      {error && <Text accessibilityRole="alert" style={[rtlText,{color:theme.colors.textSecondary}]}>
        {ar?'تعذّر تفعيل الخيار. يمكنك متابعة التدريب كالمعتاد.':'Could not enable this option. You can keep practising.'}
      </Text>}
      {prefs.enabled && permission==='enabled' ? <View style={[styles.row,rtlRow]}>
        <Text style={[styles.label,rtlText,{color:theme.colors.textPrimary}]}>{ar?'الإشعارات مفعّلة':'Notifications enabled'}</Text>
        <Switch accessibilityLabel={ar?'الإشعارات':'Notifications'} value onValueChange={()=>void change({...prefs,enabled:false})}/>
      </View> : <ActionButton disabled={!ready || working} onPress={()=>void enable()}
        label={permission==='settings' ? (ar?'فتح إعدادات الإشعارات في Android':'Open Android settings') : (ar?'تفعيل الإشعارات':'Enable notifications')}/>}
      {prefs.enabled && permission==='enabled' ? <>
        {options.map(([key,en,arabic]) => <View key={key} style={[styles.row,rtlRow]}>
          <Text style={[styles.label,rtlText,{color:theme.colors.textPrimary}]}>{ar ? arabic : en}</Text>
          <Switch accessibilityLabel={ar ? arabic : en} value={prefs[key]} onValueChange={value => void change({ ...prefs,[key]:value,
            ...(key==='training'?{streak:value,long:value}:{}),
            ...(key==='achievements'?{results:value}:{}) })} />
        </View>)}
        {times.filter(([key]) => key === 'streakAt' ? prefs.streak : prefs.quiet).map(([key,en,arabic]) =>
          <View key={key} style={[styles.row,rtlRow]}>
            <Text style={[styles.label,rtlText,{color:theme.colors.textPrimary}]}>{ar ? arabic : en}</Text>
            <TextInput key={key+prefs[key]+(invalidTime?.key===key?invalidTime.attempt:0)} defaultValue={prefs[key]} maxLength={5} accessibilityLabel={ar ? arabic : en}
              style={[styles.time,{color:theme.colors.textPrimary,borderColor:theme.colors.border}]}
              onEndEditing={({nativeEvent}) => {
                const value = nativeEvent.text.trim().replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)%16));
                if (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) { setInvalidTime(null); void change({ ...prefs,[key]:value }); }
                else setInvalidTime(previous=>({key,attempt:(previous?.attempt??0)+1}));
              }} />
          </View>)}
        {invalidTime && <Text accessibilityRole="alert" style={[rtlText,{color:theme.colors.textPrimary}]}>
          {ar?'لم يُحفظ الوقت. أدخله بنظام 24 ساعة مثل 20:30.':'Time was not saved. Use 24-hour time, for example 20:30.'}
        </Text>}
      </> : null}
    </SurfaceCard>
    {Platform.OS === 'android' ? <SurfaceCard>
      <SectionHeader title={ar ? 'أدوات الشاشة الرئيسية' : 'Home screen widgets'} />
      <Text style={[TYPOGRAPHY.caption,rtlText,{color:theme.colors.textSecondary}]}>
        {ar ? 'اضغط مطولًا على الشاشة الرئيسية في Android، ثم اختر الأدوات وابحث عن ANODOS.' :
          'Touch and hold the Android home screen, choose Widgets, then look for ANODOS.'}
      </Text>
    </SurfaceCard> : null}
  </>;
}

const styles = StyleSheet.create({
  row:{ flexDirection:'row', alignItems:'center', minHeight:45, gap:SPACING.md },
  label:{ ...TYPOGRAPHY.body, flex:1 },
  time:{ borderWidth:1, borderRadius:10, paddingHorizontal:SPACING.md, minHeight:44, fontVariant:['tabular-nums'] },
});
