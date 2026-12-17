import React, {useState} from 'react';
import {Linking, Platform, ScrollView, Switch, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {useRouter,useLocalSearchParams} from 'expo-router';
import {useTheme} from '../src/providers/ThemeProvider';
import {useI18n} from '../src/providers/I18nProvider';
import {ActionButton,ScreenHeader,SectionHeader,SurfaceCard} from '../src/components/UiPrimitives';
import {buildLabel,globalCoach,supportAddress} from '../src/lib/release';

export default function About(){
  const {theme}=useTheme();
  const {locale,t,rtlText,rtlRow}=useI18n();
  const router=useRouter();
  const {page}=useLocalSearchParams<{page?:string}>();
  const [info,setInfo]=useState(false);
  const [error,setError]=useState('');
  const ar=locale==='ar';
  const text={color:theme.colors.textSecondary,fontSize:15,lineHeight:24};
  const title=page==='licenses'?t('settings.sources'):page==='privacy'?t('settings.policy'):page==='support'?t('settings.support'):t('settings.about');
  async function open(url:string){
    setError('');
    try{await Linking.openURL(url);}
    catch{setError(url.startsWith('mailto:')?t('settings.mailFallback'):t('common.errorGeneric'));}
  }
  function report(){
    const details=info?'ANODOS '+buildLabel+'\n'+(Platform.OS==='android'?'Android API ':Platform.OS+' ')+Platform.Version+'\n\n':'';
    const subject=ar?'أنودوس · الإبلاغ عن مشكلة':'ANODOS · Report a problem';
    const prompt=ar?'ما الذي حدث؟\n\nما الخطوات التي سبقت المشكلة؟\n\nنوع الهاتف وإصدار النظام (اختياري)\n':'What happened?\n\nSteps to reproduce\n\nPhone model and OS version (optional)\n';
    void open('mailto:'+supportAddress+'?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(details+prompt));
  }
  return <SafeAreaView style={{flex:1,backgroundColor:theme.colors.canvas}}>
    <ScrollView contentContainerStyle={{padding:18,gap:16,paddingBottom:48}}>
      <ScreenHeader title={title} onBack={()=>router.canGoBack()?router.back():router.replace('/settings')}/>
      {page==='support'?<SurfaceCard>
        <SectionHeader title="KALLIPOLIS" subtitle={t('settings.supportHint')}/>
        <Text selectable style={{color:theme.colors.accentAzure,fontSize:16,writingDirection:'ltr'}}>{supportAddress}</Text>
        <ActionButton wrapLabel label={t('settings.email')} onPress={()=>void open('mailto:'+supportAddress)}/>
        <View style={[rtlRow,{alignItems:'center',gap:10}]}>
          <Text style={[text,rtlText,{flex:1}]}>{t('settings.includeSystem')}</Text>
          <Switch accessibilityLabel={t('settings.includeSystem')} value={info} onValueChange={setInfo}/>
        </View>
        <ActionButton wrapLabel variant="secondary" testID="report-issue" label={t('settings.report')} onPress={report}/>
      </SurfaceCard>:page==='privacy'?<SurfaceCard>
        <SectionHeader title="ANODOS · KALLIPOLIS"/>
        <Text selectable style={[text,rtlText]}>{t('settings.policyBody')}</Text>
        <Text selectable style={{color:theme.colors.textPrimary,writingDirection:'ltr'}}>{supportAddress}</Text>
      </SurfaceCard>:page==='licenses'?<>
        <SurfaceCard>
          <SectionHeader title="Codeforces"/>
          <Text style={[text,rtlText]}>{t('settings.publicData')}</Text>
          <ActionButton variant="secondary" label="Codeforces API" onPress={()=>void open('https://codeforces.com/apiHelp')}/>
        </SurfaceCard>
        {globalCoach && <SurfaceCard>
          <SectionHeader title="Daniel Volostnov (denkCF)" subtitle="Codeforces Users Submissions End 2024"/>
          <Text style={[text,rtlText]}>{t('settings.credit')}</Text>
          <ActionButton variant="secondary" label={t('settings.sourceLink')} onPress={()=>void open('https://huggingface.co/datasets/denkCF/UsersCodeforcesSubmissionsEnd2024/tree/94ac693b96ef3ad0e1e0070a38e0c97b98d92738')}/>
          <ActionButton variant="secondary" label="CC BY 4.0" onPress={()=>void open('https://creativecommons.org/licenses/by/4.0/')}/>
        </SurfaceCard>}
        <SurfaceCard>
          <SectionHeader title={t('settings.libraries')}/>
          <Text style={[text,rtlText]}>{t('settings.libraryNote')}</Text>
          {['React Native','Expo','SQLite'].map((name,i)=><ActionButton key={name} variant="secondary" label={name} onPress={()=>void open(['https://github.com/facebook/react-native/blob/main/LICENSE','https://github.com/expo/expo/blob/main/LICENSE','https://sqlite.org/copyright.html'][i]!)}/>)}
        </SurfaceCard>
      </>:<SurfaceCard>
        <SectionHeader title="ANODOS" subtitle={t('settings.initiative')}/>
        <Text style={[text,rtlText]}>{t('settings.footerVersion',{version:buildLabel})}</Text>
        <ActionButton wrapLabel variant="secondary" label={t('settings.sources')} onPress={()=>router.push('/about?page=licenses')}/>
        <ActionButton wrapLabel variant="secondary" label={t('settings.policy')} onPress={()=>router.push('/about?page=privacy')}/>
      </SurfaceCard>}
      {error?<Text accessibilityRole="alert" style={[text,rtlText]}>{error}</Text>:null}
    </ScrollView>
  </SafeAreaView>;
}
