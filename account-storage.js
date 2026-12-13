/* Device-side profile separation. Authentication and cloud authorization stay server-side. */
(function(root){
  'use strict';
  var marker='fftp-account-view-v2', prefix='fftp-v2:';
  var guest='guest';
  function account(userId){
    return typeof userId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(userId)?'user:'+userId:null;
  }
  function valid(scope){
    return scope===guest||typeof scope==='string'&&/^user:[A-Za-z0-9_-]{1,128}$/.test(scope);
  }
  function active(){
    try{var s=root.localStorage.getItem(marker);return valid(s)?s:guest;}catch(e){return guest;}
  }
  function select(scope){
    if(!valid(scope))return false;
    try{
      if(scope===guest)root.localStorage.removeItem(marker);
      else if(active()!==scope)root.localStorage.setItem(marker,scope);
      return active()===scope;
    }catch(e){try{root.localStorage.removeItem(marker);}catch(ignore){}return false;}
  }
  function open(scope){
    var base=valid(scope)?prefix+scope+':':null;
    function keys(){
      if(!base)return [];
      var out=[],raw=root.localStorage;
      for(var i=0;i<raw.length;i++){var k=raw.key(i);if(k&&k.indexOf(base)===0)out.push(k.slice(base.length));}
      return out;
    }
    return Object.freeze({
      scope:scope,
      matchesKey:function(storageKey,field){return !!base&&storageKey===base+field;},
      getItem:function(key){return base?root.localStorage.getItem(base+key):null;},
      setItem:function(key,value){if(base)root.localStorage.setItem(base+key,value);},
      removeItem:function(key){if(base)root.localStorage.removeItem(base+key);},
      key:function(i){return keys()[i]??null;},
      get length(){return keys().length;}
    });
  }
  function legacyPresent(){
    try{
      var raw=root.localStorage;
      return !!(raw.getItem('ff_teams_v1')||raw.getItem('ff_season_v1')||raw.getItem('ff_roster_v1')||
        raw.getItem('ff_notes')||raw.getItem('ff_plays')||raw.getItem('ff_tournament_active')||raw.getItem('ff_pro_v1'));
    }catch(e){return false;}
  }
  function watch(expected,onChange){
    function check(){if(expected!==active())onChange();}
    root.addEventListener('storage',function(e){if(e.key===marker||e.key===null)check();});
    root.addEventListener('pageshow',function(e){if(e.persisted)check();});
  }
  root.FFTPAccountStorage=Object.freeze({account:account,active:active,select:select,open:open,legacyPresent:legacyPresent,watch:watch});
})(window);
