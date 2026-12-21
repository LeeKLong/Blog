import AboutButton from './components/AboutButton'
import AutoplayPrompt from './components/AutoplayPrompt'
import ChromeBackground from './components/ChromeBackground'
import HeroTitle from './components/HeroTitle'
import Lyrics from './components/Lyrics'
import MusicPlayer from './components/MusicPlayer'
import SiteLogo from './components/SiteLogo'
import SocialLinks from './components/SocialLinks'

export default function App() {
  return (
    <>
      <ChromeBackground />
      <HeroTitle />
      <Lyrics />
      <SiteLogo />
      <AboutButton />
      <SocialLinks />
      <MusicPlayer />
      <AutoplayPrompt />
    </>
  )
}
