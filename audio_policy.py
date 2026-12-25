"""FluidSynth audio-buffer policy shared by the main and preview players."""

# Windows WASAPI shared mode ignores audio.period-size and chooses the device
# period instead. The Linux/PipeWire setting of 3 periods left only 30 ms on the
# current machine (3 * 480 frames at 48 kHz), which can cause intermittent
# crackling when the audio thread is briefly delayed. Keep at least the
# FluidSynth Windows default of 8 periods (~80 ms here), while still allowing
# a larger value to be configured explicitly.
WINDOWS_MIN_AUDIO_PERIODS = 8


def resolve_audio_periods(system: str, configured_periods: int) -> int:
    """Return the effective FluidSynth audio.periods value for this platform."""
    periods = int(configured_periods)
    if system == "Windows":
        return max(periods, WINDOWS_MIN_AUDIO_PERIODS)
    return periods
