import { useEffect, useMemo, useState } from 'react';
import { Image, Modal, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Sharing from 'expo-sharing';
import { SPACING, TYPOGRAPHY } from '@anodos/design-tokens';
import { androidDevice } from '../lib/android-device';
import { useI18n } from '../providers/I18nProvider';
import { useTheme } from '../providers/ThemeProvider';
import { ActionButton, ScreenHeader, SegmentedControl } from './UiPrimitives';

export function ShareImageSheet({ title, close, handle, stats, rating }: {
  title: string;
  close: () => void;
  handle?: string;
  stats: readonly string[];
  rating?: readonly number[];
}) {
  const { theme, spectrum } = useTheme();
  const { locale, isRTL, rtlRow, rtlText } = useI18n();
  const ar = locale === 'ar';
  const [shape, setShape] = useState<'square' | 'portrait'>('square');
  const [includeHandle, setIncludeHandle] = useState(false);
  const [uri, setUri] = useState<string>();
  const [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  const model = useMemo(() => JSON.stringify({
    title, stats: includeHandle && handle ? [handle, ...stats] : stats,
    rating, spectrum, badge: !handle, light: theme.mode === 'light', rtl: isRTL, portrait: shape === 'portrait',
  }), [title,stats,rating,spectrum,theme.mode,isRTL,shape,includeHandle,handle]);

  useEffect(() => {
    let active = true;
    setUri(undefined);
    setError(false);
    setSaved(false);
    void androidDevice?.renderCard(model).then(result => {
      if (active) setUri(result);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [model]);

  const share = async () => {
    if (!uri) return;
    try { await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: ar ? 'مشاركة الصورة' : 'Share image' }); }
    catch { setError(true); }
  };
  const save = async () => {
    if (!uri) return;
    try { if (await androidDevice?.saveCard(uri)) setSaved(true); }
    catch { setError(true); }
  };

  return (
    <Modal animationType="none" visible onRequestClose={close}>
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.canvas }}>
        <ScrollView contentContainerStyle={styles.content}>
          <ScreenHeader title={ar ? 'معاينة الصورة' : 'Image preview'} onBack={close} />
          <SegmentedControl value={shape} onChange={setShape} options={[
            {key:'square',label:ar ? 'مربعة' : 'Square'}, {key:'portrait',label:ar ? 'قصة' : 'Story'},
          ]} />
          {handle ? (
            <View style={[styles.row,rtlRow]}>
              <Text style={[TYPOGRAPHY.body,rtlText,{color:theme.colors.textPrimary}]}>{ar ? 'إظهار اسم الحساب' : 'Include account name'}</Text>
              <Switch accessibilityLabel={ar ? 'إظهار اسم الحساب' : 'Include account name'} value={includeHandle} onValueChange={setIncludeHandle} />
            </View>
          ) : null}
          {uri ? <Image source={{uri}} resizeMode="contain" accessibilityLabel={title}
            style={{width:'100%',maxHeight:510,alignSelf:'center',aspectRatio:shape === 'square' ? 1 : 9/16}} /> : null}
          {!androidDevice || error || saved ? (
            <Text accessibilityLiveRegion="polite" style={[rtlText,{color:theme.colors.textSecondary}]}>
              {saved ? (ar ? 'حُفظت الصورة.' : 'Image saved.') : error ? (ar ? 'تعذّر تجهيز الصورة أو فتحها.' : 'The image could not be prepared or opened.') :
                (ar ? 'تصدير الصور متاح في تطبيق Android.' : 'Image export is available in the Android app.')}
            </Text>
          ) : null}
          <ActionButton label={ar ? 'مشاركة الصورة' : 'Share image'} disabled={!uri} onPress={() => void share()} />
          <ActionButton label={ar ? 'حفظ الصورة' : 'Save image'} variant="secondary" disabled={!uri} onPress={() => void save()} />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: { padding:SPACING.lg, gap:SPACING.md },
  row: { justifyContent:'space-between', alignItems:'center', paddingVertical:SPACING.sm },
});
