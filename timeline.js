// Replay a guest's pedals with the spacing they had on the guest's device.
// Every command carries the sender's own clock. A reliable stream delivers
// everything behind a lost packet in one bunch, and keeping just the newest
// command used to erase short steering inputs. Times are in milliseconds.
const WINDOW=256, SPARE=60, SILENCE=480, LATE=150, HALF=500/120
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v))

export function commandTimeline(){
  const queue=[], trips=[]
  let control={brake:1}, reset=false, pit=false
  // The guest's time reached by the simulation, and the time of the command
  // in force. The second falls behind only after a late bunch.
  let played=-Infinity, cursor=-Infinity
  let lag, goal, applied=0, last, heard=0, excused=0

  // The difference between two unsynchronized clocks is unknown but steady,
  // so only its variation matters. Play far enough behind the quickest
  // packets to have nine out of ten commands at hand when they are due.
  function measure(trip){
    trips.push(trip)
    if(trips.length>WINDOW)trips.shift()
    const sorted=trips.slice().sort((a,b)=>a-b)
    goal=Math.min(sorted[Math.floor(.9*(sorted.length-1))],sorted[0]+SPARE)
  }
  function restart(){
    queue.length=trips.length=0
    lag=undefined
    played=cursor=-Infinity
  }
  return {
    // Host time of the last command, 0 until the guest has joined the race.
    get heard(){return heard},
    // `measured` is false for packets that have waited for this busy tab.
    push(command,sent,now,measured=true){
      const silence=now-heard
      heard=now
      excused=0
      // Buttons act at once. A late packet must not swallow them.
      reset||=!!command.reset
      pit||=!!command.pit
      const {steer,throttle,brake}=command
      if(!(Number.isFinite(sent)&&sent>0)){
        // An older game sends no clock. Apply its latest command as it comes.
        restart()
        applied=0
        control={steer,throttle,brake}
        return
      }
      // The clock of a sleeping device may have stopped.
      if(measured&&silence>SILENCE)restart()
      if(measured||!trips.length)measure(now-sent)
      // Direct links may reorder packets. The newest command always wins.
      if(sent<=(queue.at(-1)?.sent??applied))return
      queue.push({sent,steer,throttle,brake})
      if(queue.length>WINDOW)queue.shift()
    },
    // This tab was frozen. The guest could not be heard, which is not silence.
    excuse(ms){
      if(!excused)excused=ms
    },
    // The command in force during the physics step that ends at this host time.
    play(at){
      if(trips.length){
        // Follow the network slowly: a change shifts the car along its path.
        const elapsed=last===undefined?0:Math.max(0,at-last)
        if(lag===undefined||Math.abs(goal-lag)>100)lag=goal
        else lag+=clamp(goal-lag,-.02*elapsed,.03*elapsed)
        last=at
        played=Math.max(played,at-lag)
        // Catch up with a late bunch at double speed. Skipping it would lose
        // a short turn, playing it in full would keep the car behind.
        const next=queue[0]?.sent
        if(next<played-12&&next<cursor)cursor=Math.max(next,played-LATE)
        cursor=Math.min(played,cursor===-Infinity?played:cursor+2*elapsed)
        // Half a step ahead, so that the rounding to 1/120 s has no bias.
        while(queue.length&&queue[0].sent<=cursor+HALF){
          control=queue.shift()
          applied=control.sent
        }
      }
      const quiet=at-heard>SILENCE+excused
      const result=quiet?{brake:1}:{steer:control.steer,throttle:control.throttle,brake:control.brake}
      result.reset=reset
      result.pit=pit
      reset=pit=false
      return result
    },
    // How much of the guest's own time is already part of the simulation.
    // Their sum is exact, so the guest can continue from precisely there.
    progress(now){
      if(!applied)return {ack:0,age:now-heard}
      const age=Math.round(clamp(played-applied,0,480))
      return {ack:Math.round((played-age)*100)/100,age}
    }
  }
}
