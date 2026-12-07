// Local audio analysis. Captured audio is never routed to the speakers.

// ------------------------------------------------------------------------------------------------------
// Section 1: Initialize audio capture and frequency analysis

// Initialize audio capture and frequency analysis.
// param:
// none
// returns:
// function that reads the three frequency bands
export function setupAudio()
{
    const mode = document.getElementById('scene-audio'), status = document.getElementById('scene-audio-status');
    let ctx, analyser, data, source, stream, player, generation = 0;
    const bands = new Float32Array(3);
    // Release the active audio source and reset frequency bands.
    // param:
    // none
    // returns:
    // nothing
    function stop()
    {
        if (source)
        {
            source.disconnect();
            source = null;
        }
        if (analyser)
        {
            analyser.disconnect();
            analyser = null;
        }
        if (stream)
        {
            stream.getTracks().forEach(t => t.stop());
            stream = null;
        }
        if (player)
        {
            player.pause();
            player = null;
        }
        bands.fill(0);
    }
    // Start the selected audio source and handle permissions.
    // param:
    // none
    // returns:
    // Promise for audio startup
    async function start()
    {
        const token = ++generation;
        stop();
        if (mode.value === 'off')
        {
            status.textContent = 'Audio off';
            return;
        }
        try
        {
            const selected = mode.value;
            if (selected === 'desktop')
            {
                if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('Desktop capture is unavailable. Try Chrome or Edge.');
                const captured = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true, systemAudio: 'include' });
                if (token !== generation)
                {
                    captured.getTracks().forEach(t => t.stop());
                    return;
                }
                stream = captured;
                if (!stream.getAudioTracks().length) throw new Error('No audio shared. Select Entire Screen and enable system audio.');
                for (const track of stream.getTracks()) track.addEventListener('ended', () =>
                {
                    if (token === generation)
                    {
                        ++generation;
                        stop();
                        mode.value = 'off';
                        status.textContent = 'Desktop capture stopped';
                    }
                });
            }
            ctx ??= new AudioContext();
            await ctx.resume();
            if (token !== generation) return;
            analyser = ctx.createAnalyser();
            analyser.fftSize = 2048;
            analyser.smoothingTimeConstant = .65;
            data = new Uint8Array(analyser.frequencyBinCount);
            if (selected === 'desktop')
            {
                source = ctx.createMediaStreamSource(stream);
                source.connect(analyser);
            }
            else if (selected === 'mic')
            {
                const s = await navigator.mediaDevices.getUserMedia({ audio: true });
                if (token !== generation)
                {
                    s.getTracks().forEach(t => t.stop());
                    return;
                }
                stream = s;
                source = ctx.createMediaStreamSource(s);
                source.connect(analyser);
            }
            else 
            {
                player = new Audio('models/duality_music.mp3');
                player.loop = true;
                source = ctx.createMediaElementSource(player);
                source.connect(analyser);
                analyser.connect(ctx.destination);
                await player.play();
            }
            if (token === generation) status.textContent = selected === 'desktop' ? 'Desktop audio active' : 'Audio active';
        } catch (e)
        {
            if (token === generation)
            {
                stop();
                mode.value = 'off';
                status.textContent = 'Audio unavailable: ' + e.message;
            }
        }
    }
    mode.addEventListener('change', start);
    document.getElementById('scene-select').addEventListener('change', e =>
    {
        if (e.target.value !== 'vapor')
        {
            mode.value = 'off';
            ++generation;
            stop();
            status.textContent = 'Audio off';
        }
    });
    return () =>
    {
        if (!source || !analyser) return bands;
        analyser.getByteFrequencyData(data);
        const ranges = [[45, 180], [180, 900], [900, 4500]];
        for (let i = 0; i < 3; i++)
        {
            let sum = 0, count = 0;
            for (let k = Math.max(1, Math.ceil(ranges[i][0] * analyser.fftSize / ctx.sampleRate)); k < Math.min(data.length, Math.ceil(ranges[i][1] * analyser.fftSize / ctx.sampleRate)); k++)
            {
                sum += data[k];
                count++;
            }
            const v = Math.max(0, (sum / Math.max(1, count) / 255 - .12) / .88);
            bands[i] += (v - bands[i]) * (v > bands[i] ? .45 : .12);
        }
        return bands;
    };
}